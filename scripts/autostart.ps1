<#
Makes the Mailcode service start hidden every time you log in to Windows,
and starts it right now.

    powershell -ExecutionPolicy Bypass -File scripts\autostart.ps1            # turn on
    powershell -ExecutionPolicy Bypass -File scripts\autostart.ps1 -Remove    # turn off and stop

It adds one shortcut to your Startup folder. Nothing needs administrator rights.
#>
param([switch]$Remove)

$ErrorActionPreference = 'Stop'
$receiver = Join-Path (Split-Path $PSScriptRoot -Parent) 'receiver'
$python   = Join-Path $receiver '.venv\Scripts\pythonw.exe'
$shortcut = Join-Path ([Environment]::GetFolderPath('Startup')) 'Mailcode.lnk'

function Stop-Mailcode {
    # Only a Mailcode service started from this project's own Python is touched.
    Get-CimInstance Win32_Process -Filter "Name LIKE 'python%'" |
        Where-Object { $_.CommandLine -like "*$receiver*" -and $_.CommandLine -like '*mailcode.server*' } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

if ($Remove) {
    Remove-Item $shortcut -ErrorAction SilentlyContinue
    Stop-Mailcode
    'Mailcode no longer starts with Windows, and has been stopped.'
    return
}

if (-not (Test-Path $python)) {
    throw "Set up the service first (see README): $python does not exist."
}

$link = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcut)
$link.TargetPath       = $python
$link.Arguments        = '-m mailcode.server'
$link.WorkingDirectory = $receiver
$link.Description      = 'Mailcode: finds emailed sign-in codes'
$link.Save()

Stop-Mailcode
Start-Sleep -Milliseconds 500
Start-Process -FilePath $python -ArgumentList '-m', 'mailcode.server' -WorkingDirectory $receiver
'Mailcode now starts hidden with Windows, and is running.'
