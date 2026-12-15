@echo off
setlocal
cd /d "%~dp0"
where.exe node >nul 2>&1
if errorlevel 1 (
  echo Install Node.js 22.13 or later, then run this launcher again.
  pause
  exit /b 1
)
if not exist "server\node_modules\mongoose\package.json" goto setup
if not exist "client\node_modules\vite\package.json" goto setup
goto launch
:setup
call npm.cmd run setup
if errorlevel 1 goto failed
:launch
echo Starting APIWatch. Open http://127.0.0.1:4000 once the server is ready.
call npm.cmd start
if errorlevel 1 goto failed
exit /b 0
:failed
echo APIWatch could not start. See README.md for troubleshooting.
pause
exit /b 1
