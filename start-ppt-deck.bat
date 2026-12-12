@echo off
setlocal
cd /d "%~dp0"
title PPT Stage Deck Controller

echo ===================================================
echo   Starting PPT Stage Deck Server (Port 8890)...
echo ===================================================

:: 1. Clean up any orphaned process on port 8890 and stale PowerPoint COM
echo Cleaning up stale processes...
for /f "tokens=5" %%a in ('netstat -aon ^| findstr ":8890" ^| findstr "LISTENING"') do (
    echo Killing stale process PID %%a on port 8890...
    taskkill /F /PID %%a >nul 2>&1
)
taskkill /F /IM POWERPNT.EXE >nul 2>&1

:: 2. Locate node runtime (prefer bundled portable runtime\node.exe or node.exe)
set "NODE_BIN=node"
if exist "%~dp0runtime\node.exe" set "NODE_BIN=%~dp0runtime\node.exe"
if exist "%~dp0node.exe" set "NODE_BIN=%~dp0node.exe"

if "%NODE_BIN%"=="node" (
    where node >nul 2>&1
    if errorlevel 1 (
        echo.
        echo [ERROR] Node.js was not found on this PC.
        echo Please install Node.js LTS from https://nodejs.org/ or use the Portable Release.
        pause
        exit /b 1
    )
)

:: 3. Auto-install dependencies if node_modules is missing
if not exist "%~dp0node_modules\" (
    echo [First Run] Installing dependencies ^(npm install --omit=dev^)...
    call npm install --omit=dev
    if errorlevel 1 (
        echo.
        echo [ERROR] Failed to install dependencies. Please check your network connection.
        pause
        exit /b 1
    )
)

echo Launching server.mjs using "%NODE_BIN%"...
"%NODE_BIN%" server.mjs

if %errorlevel% neq 0 (
    echo.
    echo [ERROR] Server exited with error code %errorlevel%.
    pause
)
