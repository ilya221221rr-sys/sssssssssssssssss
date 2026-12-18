@echo off
setlocal
title Gartic Assistant - Windows EXE Build

cd /d "%~dp0"
if errorlevel 1 (
  echo ERROR: Cannot open project folder.
  pause
  exit /b 1
)

where node >nul 2>nul
if errorlevel 1 (
  echo ERROR: Node.js is not installed or not in PATH.
  echo Install Node.js LTS from https://nodejs.org/ and reopen this file.
  pause
  exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
  echo ERROR: npm was not found. Reinstall Node.js LTS.
  pause
  exit /b 1
)

echo.
echo [1/3] Installing project dependencies...
call npm install
if errorlevel 1 goto failed

echo.
echo [2/3] Building the application...
call npm run build
if errorlevel 1 goto failed

echo.
echo [3/3] Creating the Windows installer...
call npx electron-builder --win nsis
if errorlevel 1 goto failed

echo.
echo SUCCESS! Installer is in the release folder.
if exist "%~dp0release" explorer "%~dp0release"
pause
exit /b 0

:failed
echo.
echo BUILD FAILED. Read the error messages above.
pause
exit /b 1
