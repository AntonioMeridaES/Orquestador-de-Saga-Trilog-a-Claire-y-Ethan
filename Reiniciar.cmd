@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Servidor.ps1" -Action Restart -OpenBrowser
if errorlevel 1 pause
