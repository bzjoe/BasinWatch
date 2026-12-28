@echo off
setlocal
title BasinWatch Desktop Local Launcher

rem Always run from the folder containing this batch file
cd /d "%~dp0"

echo ========================================================
echo   BasinWatch Desktop - Local Portal Launcher (p3 v0.3.0)
echo ========================================================
echo.

rem Preferred zero-install path: serve the prebuilt portal\ bundle using built-in Windows PowerShell
if not exist "portal\index.html" goto :try_node
if not exist "serve_local.ps1" goto :try_node

where powershell.exe >nul 2>&1
if errorlevel 1 goto :try_node

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve_local.ps1" -Root "%~dp0portal" -StartPort 3000
set "EXIT_CODE=%errorlevel%"
echo.
if not "%EXIT_CODE%"=="0" echo [ERROR] Local server exited with code %EXIT_CODE%.
pause
exit /b %EXIT_CODE%

:try_node
rem Fallback path for source-only copies: run Vite dev server if Node.js is installed
where node >nul 2>&1
if not errorlevel 1 goto :node_ready
if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%" & goto :node_ready
if exist "%ProgramFiles(x86)%\nodejs\node.exe" set "PATH=%ProgramFiles(x86)%\nodejs;%PATH%" & goto :node_ready
if exist "%LocalAppData%\Programs\nodejs\node.exe" set "PATH=%LocalAppData%\Programs\nodejs;%PATH%" & goto :node_ready

echo [ERROR] Could not find the prebuilt portal\ folder or Node.js.
echo Please re-download the complete project folder including portal\ and serve_local.ps1,
echo or install Node.js 18+ from https://nodejs.org/ to run from source.
echo.
pause
exit /b 1

:node_ready
if exist "node_modules\" goto :start_dev
echo Installing project dependencies for source mode...
echo.
call npm install
if errorlevel 1 goto :failed
echo.

:start_dev
echo Starting development server on http://localhost:3000 ...
echo Keep this window open while using the portal. Press Ctrl+C to stop.
echo.
start "" /b cmd /c "ping -n 4 127.0.0.1 >nul & start "" http://localhost:3000"
call npm run dev
set "EXIT_CODE=%errorlevel%"
echo.
if not "%EXIT_CODE%"=="0" echo [ERROR] Server exited with code %EXIT_CODE%.
pause
exit /b %EXIT_CODE%

:failed
echo.
echo [ERROR] npm install failed. Check the messages above.
pause
exit /b 1
