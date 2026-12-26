@echo off
setlocal
title Company Directory
cd /d "%~dp0"

call :check_node
if not errorlevel 1 goto start_server

echo Node.js 22.13 or later is needed to run the Company Directory.
set "ANSWER="
set /p "ANSWER=Install the current LTS version now? [Y/N] "
if /i not "%ANSWER%"=="Y" goto manual
echo.
call winget install --id OpenJS.NodeJS.LTS --exact --source winget --accept-source-agreements --accept-package-agreements
rem This window still has the old PATH, so add the new Node.js folder by hand.
set "PATH=%ProgramFiles%\nodejs;%PATH%"
call :check_node
if errorlevel 1 goto manual
echo.

:start_server
if not exist "database.csv" goto no_data
if not defined PORT set PORT=3000
rem Wait in the background until the server answers, then open the browser.
start "" /b cmd /c "curl -s -o nul --retry 20 --retry-delay 1 --retry-connrefused http://localhost:%PORT%/ && start http://localhost:%PORT%/"
node --disable-warning=ExperimentalWarning web\server.js
echo.
echo The server has stopped.
goto end

:manual
echo.
echo Node.js is not ready. Install the LTS version from https://nodejs.org and run this file again.
goto end

:no_data
echo database.csv was not found. Put the CSV file from the extension in this folder and name it database.csv:
echo %CD%

:end
echo.
pause
exit /b

rem Sets errorlevel to 0 if a recent enough Node.js is available.
:check_node
node --version >nul 2>nul
if errorlevel 1 exit /b 1
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)"
exit /b %errorlevel%
