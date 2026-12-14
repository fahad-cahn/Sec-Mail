<#
Runs a command on a separate, invisible Windows desktop and prints its output.

Browser tests open real browser windows and tabs. Run normally, those show up
in Alt+Tab and on the taskbar while the test runs. Started through this script,
the browser lives on its own desktop, so nothing appears on yours.

    powershell -ExecutionPolicy Bypass -File scripts\run-hidden.ps1 node some-test.cjs
#>
param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Command)

$ErrorActionPreference = 'Stop'
if (-not $Command) { throw 'Give the command to run, for example: node some-test.cjs' }

Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class HiddenDesktop {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct STARTUPINFO {
    public int cb; public string lpReserved; public string lpDesktop; public string lpTitle;
    public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
    public short wShowWindow, cbReserved2; public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct PROCESS_INFORMATION { public IntPtr hProcess, hThread; public int dwProcessId, dwThreadId; }

  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern IntPtr CreateDesktop(string name, IntPtr device, IntPtr devmode, int flags, uint access, IntPtr security);
  [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CreateProcess(string app, System.Text.StringBuilder commandLine, IntPtr pa, IntPtr ta, bool inherit,
    uint flags, IntPtr env, string cwd, ref STARTUPINFO si, out PROCESS_INFORMATION pi);
  [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr handle, uint ms);
  [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr handle, out uint code);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);

  // Runs `commandLine` on the desktop called `name` and waits for it. Returns its exit code.
  public static int Run(string name, string commandLine, string cwd, uint timeoutMs) {
    const uint GENERIC_ALL = 0x10000000, CREATE_NO_WINDOW = 0x08000000;
    IntPtr desktop = CreateDesktop(name, IntPtr.Zero, IntPtr.Zero, 0, GENERIC_ALL, IntPtr.Zero);
    if (desktop == IntPtr.Zero) throw new System.ComponentModel.Win32Exception();
    try {
      var si = new STARTUPINFO(); si.cb = Marshal.SizeOf(typeof(STARTUPINFO)); si.lpDesktop = name;
      PROCESS_INFORMATION pi;
      if (!CreateProcess(null, new System.Text.StringBuilder(commandLine), IntPtr.Zero, IntPtr.Zero, false,
          CREATE_NO_WINDOW, IntPtr.Zero, cwd, ref si, out pi)) throw new System.ComponentModel.Win32Exception();
      WaitForSingleObject(pi.hProcess, timeoutMs);
      uint code; GetExitCodeProcess(pi.hProcess, out code);
      CloseHandle(pi.hThread); CloseHandle(pi.hProcess);
      return (int)code;
    } finally { CloseDesktop(desktop); }
  }
}
'@

# The command's output goes to a file, since it has no console on that desktop.
$log = Join-Path $env:TEMP ("mailcode-hidden-{0}.log" -f [guid]::NewGuid().ToString('N'))
$quoted = ($Command | ForEach-Object { if ($_ -match '\s') { '"' + $_ + '"' } else { $_ } }) -join ' '
$line = 'cmd.exe /d /s /c "' + $quoted + ' > "' + $log + '" 2>&1"'
$code = [HiddenDesktop]::Run('mailcode-tests', $line, (Get-Location).Path, 15 * 60 * 1000)
if (Test-Path $log) { Get-Content $log; Remove-Item $log -ErrorAction SilentlyContinue }
exit $code
