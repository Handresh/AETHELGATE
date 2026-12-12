@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Necesitas Node.js para iniciar el servidor local.
  pause
  exit /b 1
)
node server.cjs --open
if errorlevel 1 pause
