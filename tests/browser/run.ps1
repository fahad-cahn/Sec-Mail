<#
Runs the browser tests.

    powershell -ExecutionPolicy Bypass -File tests\browser\run.ps1            # the whole suite
    powershell -ExecutionPolicy Bypass -File tests\browser\run.ps1 update     # the self-update test

It starts a demo service on port 8399 that reads the sample emails in
tests\browser\mail (copied to a temporary folder first), then drives the
extension in a throwaway Microsoft Edge profile. The browser runs on a
separate, invisible desktop, so nothing appears on yours. Your own Sec-Mail
service and mailboxes are not touched.

Needs Node.js and Microsoft Edge. The first run installs the one test library.
#>
param([string]$Test = 'suite')

$ErrorActionPreference = 'Stop'
$here     = $PSScriptRoot
$root     = Split-Path (Split-Path $here -Parent) -Parent
$python   = Join-Path $root 'receiver\.venv\Scripts\python.exe'
$work     = Join-Path $env:TEMP 'mailcode-browser-test'
$port     = 8399

if (-not (Test-Path (Join-Path $here 'node_modules\playwright-core'))) {
    Push-Location $here; try { npm install --no-audit --no-fund | Out-Null } finally { Pop-Location }
}

function Stop-Demo {
    Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
        ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
}

# A fresh copy of the sample mailbox and an empty demo setup, every run.
Stop-Demo
Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force "$work\data", "$work\mail", "$work\shots" | Out-Null
Copy-Item (Join-Path $here 'mail\*.eml') "$work\mail"
$demoConfig = @{ port = $port; token = 'demo-token'; accounts = @(@{ name = 'demo'; type = 'eml_dir'; path = "$work\mail" }) }
[IO.File]::WriteAllText("$work\data\config.json", ($demoConfig | ConvertTo-Json -Depth 4))

$env:MAILCODE_DATA       = "$work\data"
$env:MAILCODE_TEST_MAIL  = "$work\mail"
$env:MAILCODE_TRIAL      = '1'  # a test never updates this folder
$env:MAILCODE_TEST_SHOTS = "$work\shots"
$demo = Start-Process -FilePath $python -ArgumentList '-m', 'mailcode.server' -WorkingDirectory (Join-Path $root 'receiver') `
    -WindowStyle Hidden -PassThru -RedirectStandardError "$work\server.log"
try {
    Start-Sleep -Seconds 3
    Push-Location $here
    & (Join-Path $root 'scripts\run-hidden.ps1') node "$Test.cjs"
    $code = $LASTEXITCODE
} finally {
    Pop-Location
    Stop-Demo
    Remove-Item Env:\MAILCODE_DATA, Env:\MAILCODE_TRIAL, Env:\MAILCODE_TEST_MAIL, Env:\MAILCODE_TEST_SHOTS -ErrorAction SilentlyContinue
}
"Screenshots: $work\shots"
exit $code
