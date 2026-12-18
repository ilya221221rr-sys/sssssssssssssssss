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
echo [1/2] Installing exact project dependencies...
if exist "package-lock.json" (
  call npm ci --no-audit --no-fund
) else (
  call npm install --no-audit --no-fund
)
if errorlevel 1 goto failed

echo.
echo [2/2] Checking, testing and creating Windows EXE files...
call npm run dist:win
if errorlevel 1 goto failed

echo.
echo SUCCESS! Installer and portable EXE are in the release folder.
if exist "%~dp0release" explorer "%~dp0release"
pause
exit /b 0

:failed
echo.
echo BUILD FAILED. Read the error messages above.
pause
exit /b 1
