@echo off
setlocal
title Company Directory
cd /d "%~dp0"

node --version >nul 2>nul
if errorlevel 1 goto no_node
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)"
if errorlevel 1 goto old_node
if not exist "database.csv" goto no_data

if not defined PORT set PORT=3000
rem Open the browser once the server has had a moment to start.
start "" /b cmd /c "ping -n 3 127.0.0.1 >nul & start http://localhost:%PORT%"
node --disable-warning=ExperimentalWarning web\server.js
echo.
echo The server has stopped.
goto end

:no_node
echo Node.js is not installed. Get the LTS version from https://nodejs.org and run this file again.
goto end

:old_node
echo Your Node.js is too old. Version 22.13 or later is needed: https://nodejs.org
goto end

:no_data
echo database.csv was not found. Put the CSV file from the extension next to run.bat and name it database.csv.

:end
echo.
pause
