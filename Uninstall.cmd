@echo off
rem Double-click this to remove Sec-Mail from this computer.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" -Uninstall
echo.
pause
