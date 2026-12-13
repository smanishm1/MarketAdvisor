@echo off
setlocal EnableExtensions DisableDelayedExpansion
title Ledgerline Paper Trader
if not exist "%~dp0app\runtime\node.exe" (
  echo Right-click the Ledgerline ZIP and choose Extract All.
  echo Then double-click Start Ledgerline in the extracted folder.
  pause
  exit /b 1
)
set "LEDGERLINE_DB=%LOCALAPPDATA%\Ledgerline\ledgerline.sqlite"
if not defined PORT set "PORT=43173"
set "browserOption=--open-browser"
if /i "%~1"=="--no-browser" set "browserOption="
echo Keep this window open while you want the paper trader to run.
echo You can close the browser and reopen it using the address below.
echo.
"%~dp0app\runtime\node.exe" "%~dp0app\scripts\start.mjs" %browserOption%
if errorlevel 1 (
  pause
  exit /b 1
)
