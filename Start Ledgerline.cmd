@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop'; $cmd=Get-Command node.exe -ErrorAction SilentlyContinue; if ($cmd) { $exe=$cmd.Source } else { $pkg=Get-AppxPackage -Name 'OpenAI.CodexPrimaryRuntime*' | Sort-Object Version -Descending | Select-Object -First 1; if ($pkg) { $exe=Join-Path $pkg.InstallLocation 'dependencies\node\bin\node.exe' } }; if (-not $exe -or -not (Test-Path -LiteralPath $exe)) { throw 'Install Node.js 22.13 or later to start Ledgerline.' }; & $exe 'scripts/start.mjs'; exit $LASTEXITCODE"
if errorlevel 1 pause
