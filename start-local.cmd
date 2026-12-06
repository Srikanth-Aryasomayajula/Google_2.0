@echo off
setlocal
where node.exe >nul 2>nul
if errorlevel 1 (
  echo Install Node.js 22 or newer, then open this launcher again.
  pause
  exit /b 1
)
node.exe "%~dp0translation-server.mjs" --open
if errorlevel 1 pause
