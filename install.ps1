<#
Sets Sec-Mail up on this computer. Run it once (double-click Install.cmd),
and again if you move the Sec-Mail folder.

It does these things, none of which need administrator rights:
  1. Finds Python, and offers to install it when it is missing.
  2. Builds Sec-Mail's own Python environment in receiver\.venv.
  3. Tells Chrome and Edge where Sec-Mail's helper is, so the extension can
     find and start the service by itself (no token to copy).
  4. Makes the service start hidden with Windows, and starts it.
  5. Opens the browser's extensions page and copies the extension folder's
     path, ready for "Load unpacked".

    powershell -ExecutionPolicy Bypass -File install.ps1
    powershell -ExecutionPolicy Bypass -File install.ps1 -NoBrowser    # skip step 5
    powershell -ExecutionPolicy Bypass -File install.ps1 -Uninstall    # what Uninstall.cmd runs
#>
param([switch]$Uninstall, [switch]$NoBrowser, [switch]$KeepData)

$ErrorActionPreference = 'Stop'
$root      = $PSScriptRoot
$receiver  = Join-Path $root 'receiver'
$extension = Join-Path $root 'extension'
$native    = Join-Path $receiver 'data\native'
$hostName  = 'com.mailcode.host'
$browsers  = 'HKCU:\Software\Google\Chrome\NativeMessagingHosts', 'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts'
$firefoxes = 'HKCU:\Software\Mozilla\NativeMessagingHosts', 'HKCU:\Software\Zen\NativeMessagingHosts',
             'HKCU:\Software\LibreWolf\NativeMessagingHosts', 'HKCU:\Software\Waterfox\NativeMessagingHosts'

if ($Uninstall) {
    'Removing Sec-Mail from this computer...'
    # Stops the service and the icon near the clock, and stops them starting with Windows.
    & (Join-Path $root 'scripts\autostart.ps1') -Remove | Out-Null
    foreach ($key in $browsers + $firefoxes) { Remove-Item (Join-Path $key $hostName) -ErrorAction SilentlyContinue }
    Remove-Item (Join-Path $root 'extension-firefox') -Recurse -Force -ErrorAction SilentlyContinue

    $data = Join-Path $receiver 'data'
    $answer = if ($KeepData) { 'n' } else { Read-Host 'Also delete your mailbox sign-ins and settings from this computer? [Y/n]' }
    if ($answer -notmatch '^\s*n') {
        Remove-Item $data -Recurse -Force -ErrorAction SilentlyContinue
        Remove-Item (Join-Path $receiver '.venv') -Recurse -Force -ErrorAction SilentlyContinue
        'Your mailbox sign-ins and settings are deleted.'
    } else {
        "Your mailbox sign-ins and settings are kept in $data"
    }
    ''
    'Sec-Mail is removed. Two things are left for you:'
    '  1. In the browser, open the extensions page and click "Remove" on Sec-Mail.'
    '  2. Delete this folder.'
    'If you used a Gmail app password, you can also delete it in your Google account.'
    return
}

# --- 1. Python

# A Python that is 3.11 or newer, as the command to run it (a program and its
# first arguments), or nothing when there is none.
function Find-Python {
    $candidates = @()
    $launcher = Get-Command py -ErrorAction SilentlyContinue
    if ($launcher) { $candidates += , @($launcher.Source, '-3') }
    $onPath = Get-Command python -ErrorAction SilentlyContinue
    # The "python" in WindowsApps is not Python: it only opens the Microsoft Store.
    if ($onPath -and $onPath.Source -notlike '*\WindowsApps\*') { $candidates += , @($onPath.Source) }
    $usual = "$env:LOCALAPPDATA\Programs\Python\Python3*\python.exe", "$env:ProgramFiles\Python3*\python.exe"
    Get-ChildItem $usual -ErrorAction SilentlyContinue | Sort-Object FullName -Descending |
        ForEach-Object { $candidates += , @($_.FullName) }

    foreach ($candidate in $candidates) {
        $program = $candidate[0]
        $first   = @($candidate | Select-Object -Skip 1)
        try {
            $newEnough = & $program @first -c 'import sys; print(int(sys.version_info >= (3, 11)))' 2>$null
            if ("$newEnough".Trim() -eq '1') { return , $candidate }
        } catch { }
    }
}

$venvPython = Join-Path $receiver '.venv\Scripts\python.exe'
if (Test-Path $venvPython) {
    # The environment still points at the Python it was made from; if that
    # Python was uninstalled since, build the environment again.
    # (Errors from these checks are expected; PowerShell 5.1 would stop on them.)
    $ErrorActionPreference = 'Continue'
    & $venvPython -c 1 2>$null
    $ErrorActionPreference = 'Stop'
    if ($LASTEXITCODE -ne 0) {
        Write-Host 'Sec-Mail''s Python environment is broken (its Python was removed). Building it again.'
        Remove-Item -Recurse -Force (Join-Path $receiver '.venv')
    }
}
if (-not (Test-Path $venvPython)) {
    $python = Find-Python
    if (-not $python) {
        'Sec-Mail needs Python (3.11 or newer), and it is not on this computer.'
        $winget = Get-Command winget -ErrorAction SilentlyContinue
        $answer = if ($winget) { Read-Host 'Install Python now? It comes from python.org through Windows'' own installer. [Y/n]' } else { 'n' }
        if ($winget -and $answer -notmatch '^\s*n') {
            & $winget.Source install --exact --id Python.Python.3.13 --scope user --accept-package-agreements --accept-source-agreements
            $python = Find-Python
        }
        if (-not $python) {
            throw 'Install Python from https://www.python.org/downloads/ (tick "Add python.exe to PATH"), then run this again.'
        }
    }
    'Setting up Sec-Mail''s own Python environment...'
    $program = $python[0]
    $first   = @($python | Select-Object -Skip 1)
    & $program @first -m venv (Join-Path $receiver '.venv')
    if (-not (Test-Path $venvPython)) { throw 'Could not create Sec-Mail''s Python environment.' }
}
# Already installed from this folder, with the same package list: nothing to
# download, so running this again also works without internet.
$ErrorActionPreference = 'Continue'
& $venvPython -m mailcode.installed check $receiver 2>$null
$alreadyInstalled = $LASTEXITCODE -eq 0
$ErrorActionPreference = 'Stop'
if (-not $alreadyInstalled) {
    'Installing Sec-Mail''s Python packages (this can take a minute the first time)...'
    & $venvPython -m pip install --quiet --disable-pip-version-check -e $receiver
    if ($LASTEXITCODE -ne 0) { throw 'Installing the Python packages failed. Check your internet connection and run this again.' }
    & $venvPython -m mailcode.installed mark $receiver
}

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
# The wrapper finds Python next to itself, so a folder name with accents or a
# percent sign (which a batch file cannot hold) still works.
$relativeHost = "@echo off`r`n`"%~dp0..\..\.venv\Scripts\python.exe`" -m mailcode.host"
Set-Content -Path $wrapper -Encoding ASCII -Value $relativeHost
$manifest = Join-Path $native "$hostName.json"
# A browser keeps an extension's ID after the folder is renamed, so the ones let
# in before stay let in.
$origins = @("chrome-extension://$id/")
if (Test-Path $manifest) { $origins += @((Get-Content $manifest -Raw | ConvertFrom-Json).allowed_origins) }
$origins = @($origins | Where-Object { $_ } | Select-Object -Unique)
@{
    name            = $hostName
    description     = 'Sec-Mail: lets the extension find and start its local service'
    path            = $wrapper
    type            = 'stdio'
    allowed_origins = $origins
} | ConvertTo-Json | Set-Content -Path $manifest -Encoding UTF8
foreach ($key in $browsers) {
    $entry = Join-Path $key $hostName
    New-Item -Path $entry -Force | Out-Null
    Set-Item -Path $entry -Value $manifest
    if ((Get-Item $entry).GetValue('') -ne $manifest) { throw "Could not register Sec-Mail's helper at $entry." }
}

# Firefox, and the browsers built on it (Zen, LibreWolf, Waterfox, Floorp), run a
# copy of the extension with a few manifest lines changed, and find the helper
# through their own place in the registry.
& $venvPython -m mailcode.firefox | Out-Null
$firefoxExtension = Join-Path $root 'extension-firefox'
$firefoxWrapper   = Join-Path $native 'host.bat'
Set-Content -Path $firefoxWrapper -Encoding ASCII -Value $relativeHost
$firefoxManifest  = Join-Path $native "$hostName.firefox.json"
$firefoxText = @{
    name               = $hostName
    description        = 'Sec-Mail: lets the extension find and start its local service'
    path               = $firefoxWrapper
    type               = 'stdio'
    allowed_extensions = @('mailcode@fahad-cahn.github.io')
} | ConvertTo-Json
[IO.File]::WriteAllText($firefoxManifest, $firefoxText)
foreach ($key in $firefoxes) {
    # Mozilla's own place always (Firefox, Zen and LibreWolf all read it); the
    # others only for a browser that is really installed.
    if ($key -notlike '*\Mozilla\*' -and -not (Test-Path (Split-Path $key))) { continue }
    $entry = Join-Path $key $hostName
    New-Item -Path $entry -Force | Out-Null
    Set-Item -Path $entry -Value $firefoxManifest
}

# --- 3. Start with Windows, and start now
& (Join-Path $root 'scripts\autostart.ps1') | Out-Null

''
'Sec-Mail is installed and running.'
''

# --- 4. The one step a browser does not let an installer do: loading the extension
$chrome = "$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
          "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe" | Where-Object { Test-Path $_ } | Select-Object -First 1
$edge   = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe" |
          Where-Object { Test-Path $_ } | Select-Object -First 1
$page   = if ($chrome) { 'chrome://extensions' } else { 'edge://extensions' }

'One step is left, and only the first time. In the browser:'
'  1. Switch on "Developer mode" (top right of the extensions page).'
'  2. Click "Load unpacked" and choose this folder:'
"       $extension"
'  3. On the Sec-Mail page that opens, click "Add mailbox".'
''
$hasFirefox = "$env:ProgramFiles\Mozilla Firefox\firefox.exe", "$env:ProgramFiles\Zen Browser\zen.exe", "$env:LOCALAPPDATA\Zen Browser\zen.exe" |
              Where-Object { Test-Path $_ } | Select-Object -First 1
if ($hasFirefox) {
    'Using Firefox or Zen? The README says how to add Sec-Mail there ("In Firefox or Zen").'
    "  Its folder is: $firefoxExtension"
    ''
}
if (-not $NoBrowser) {
    try { Set-Clipboard -Value $extension; 'The folder''s path is copied: paste it into the folder window with Ctrl+V.' } catch { }
    $browser = if ($chrome) { $chrome } else { $edge }
    if ($browser) {
        Start-Process -FilePath $browser -ArgumentList $page
        "The extensions page is opening ($page)."
    } else {
        "Open $page in Chrome or Edge."
    }
}
