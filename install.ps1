<#
Sets Mailcode up on this computer. Run it once (double-click Install.cmd),
and again if you move the Mailcode folder.

It does four things, none of which need administrator rights:
  1. Builds Mailcode's own Python environment in receiver\.venv.
  2. Tells Chrome and Edge where Mailcode's helper is, so the extension can
     find and start the service by itself (no token to copy).
  3. Makes the service start hidden with Windows.
  4. Starts the service.

    powershell -ExecutionPolicy Bypass -File install.ps1
    powershell -ExecutionPolicy Bypass -File install.ps1 -Uninstall
#>
param([switch]$Uninstall)

$ErrorActionPreference = 'Stop'
$root      = $PSScriptRoot
$receiver  = Join-Path $root 'receiver'
$extension = Join-Path $root 'extension'
$native    = Join-Path $receiver 'data\native'
$hostName  = 'com.mailcode.host'
$browsers  = 'HKCU:\Software\Google\Chrome\NativeMessagingHosts', 'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts'

if ($Uninstall) {
    & (Join-Path $root 'scripts\autostart.ps1') -Remove | Out-Null
    foreach ($key in $browsers) { Remove-Item (Join-Path $key $hostName) -ErrorAction SilentlyContinue }
    'Mailcode is stopped and no longer starts with Windows. Your mailbox sign-ins are still in receiver\data;'
    'delete that folder to remove them. Remove the extension on the browser''s extensions page.'
    return
}

# --- 1. Python environment
$venvPython = Join-Path $receiver '.venv\Scripts\python.exe'
if (-not (Test-Path $venvPython)) {
    $launcher = Get-Command py -ErrorAction SilentlyContinue
    $python   = Get-Command python -ErrorAction SilentlyContinue
    if ($launcher)    { & $launcher.Source -3 -m venv (Join-Path $receiver '.venv') }
    elseif ($python)  { & $python.Source -m venv (Join-Path $receiver '.venv') }
    else { throw 'Python 3.11 or newer is needed. Install it from https://www.python.org/downloads/ and run this again.' }
}
'Installing Mailcode''s Python packages (this can take a minute the first time)...'
& $venvPython -m pip install --quiet --disable-pip-version-check -e $receiver
if ($LASTEXITCODE -ne 0) { throw 'Installing the Python packages failed. Check your internet connection and run this again.' }

# --- 2. The helper Chrome and Edge start for the extension
# An extension loaded from a folder gets its ID from that folder's path, the
# same way in every Chromium browser: the first half of a SHA-256 of the path,
# written with the letters a to p.
$path = (Resolve-Path $extension).Path
$path = $path.Substring(0, 1).ToUpper() + $path.Substring(1)
$hash = [Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::Unicode.GetBytes($path))
$id   = -join ($hash[0..15] | ForEach-Object { [char](97 + ($_ -shr 4)); [char](97 + ($_ -band 15)) })

New-Item -ItemType Directory -Force $native | Out-Null
$wrapper = Join-Path $native 'host.cmd'
Set-Content -Path $wrapper -Encoding ASCII -Value "@echo off`r`n`"$venvPython`" -m mailcode.host"
$manifest = Join-Path $native "$hostName.json"
@{
    name            = $hostName
    description     = 'Mailcode: lets the extension find and start its local service'
    path            = $wrapper
    type            = 'stdio'
    allowed_origins = @("chrome-extension://$id/")
} | ConvertTo-Json | Set-Content -Path $manifest -Encoding UTF8
foreach ($key in $browsers) {
    $entry = Join-Path $key $hostName
    New-Item -Path $entry -Force | Out-Null
    Set-Item -Path $entry -Value $manifest
    if ((Get-Item $entry).GetValue('') -ne $manifest) { throw "Could not register Mailcode's helper at $entry." }
}

# --- 3 and 4. Start with Windows, and start now
& (Join-Path $root 'scripts\autostart.ps1') | Out-Null

''
'Mailcode is installed and running.'
''
'One step is left, and only the first time:'
'  1. Open chrome://extensions (or edge://extensions) and switch on "Developer mode".'
'  2. Click "Load unpacked" and choose this folder:'
"       $extension"
'  3. On the settings page that opens, click "Add Gmail" or "Add Outlook".'
