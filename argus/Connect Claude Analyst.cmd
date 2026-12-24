@echo off
title Connect the Claude analyst
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0app\scripts\save-key.ps1"
echo.
pause
