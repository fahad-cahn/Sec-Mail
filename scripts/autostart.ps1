<#
Makes Mailcode start every time you log in to Windows (its icon near the
clock, which starts the hidden service), and starts it right now. The installer and the extension's settings page use
this; you rarely need to run it yourself.

    powershell -ExecutionPolicy Bypass -File scripts\autostart.ps1            # turn on, and (re)start the service
    powershell -ExecutionPolicy Bypass -File scripts\autostart.ps1 -Remove    # turn off, and stop the service

With -ShortcutOnly the service itself is left as it is.
It adds one shortcut to your Startup folder. Nothing needs administrator rights.
#>
param([switch]$Remove, [switch]$ShortcutOnly)

$ErrorActionPreference = 'Stop'
$receiver = Join-Path (Split-Path $PSScriptRoot -Parent) 'receiver'
$python   = Join-Path $receiver '.venv\Scripts\pythonw.exe'
$shortcut = Join-Path ([Environment]::GetFolderPath('Startup')) 'Mailcode.lnk'

function Stop-Mailcode {
    # Only Mailcode's own service and tray icon, started from this project's Python, are touched.
    Get-CimInstance Win32_Process -Filter "Name LIKE 'python%'" |
        Where-Object { $_.CommandLine -like "*$receiver*" -and ($_.CommandLine -like '*mailcode.server*' -or $_.CommandLine -like '*mailcode.tray*') } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

if ($Remove) {
    Remove-Item $shortcut -ErrorAction SilentlyContinue
    if (-not $ShortcutOnly) { Stop-Mailcode }
    'Mailcode no longer starts with Windows.'
    return
}

if (-not (Test-Path $python)) {
    throw "Run Install.cmd first: $python does not exist."
}

$link = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcut)
$link.TargetPath       = $python
$link.Arguments        = '-m mailcode.tray'
$link.WorkingDirectory = $receiver
$link.Description      = 'Mailcode: finds emailed sign-in codes'
$link.Save()

if (-not $ShortcutOnly) {
    Stop-Mailcode
    Start-Sleep -Milliseconds 500
    Start-Process -FilePath $python -ArgumentList '-m', 'mailcode.tray' -WorkingDirectory $receiver
}
'Mailcode now starts hidden with Windows.'
