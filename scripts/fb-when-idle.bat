@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0fb-when-idle.ps1"
exit /b %ERRORLEVEL%
