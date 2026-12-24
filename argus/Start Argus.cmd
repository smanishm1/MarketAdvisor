@echo off
setlocal EnableExtensions DisableDelayedExpansion
title Argus Paper Trader
if not exist "%~dp0app\runtime\node.exe" (
  echo Right-click the Argus ZIP and choose Extract All.
  echo Then double-click Start Argus in the extracted folder.
  pause
  exit /b 1
)
echo Keep this window open while you want Argus to run.
echo You can close the browser and reopen it using the address below.
echo.
"%~dp0app\runtime\node.exe" --disable-warning=ExperimentalWarning "%~dp0app\scripts\start.mjs" --open-browser
if errorlevel 1 (
  pause
  exit /b 1
)
