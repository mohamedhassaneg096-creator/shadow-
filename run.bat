@echo off
setlocal EnableExtensions

cd /d "%~dp0"
set "VIDEOSTUDIO_DIR=%~dp0"

where node >nul 2>&1
if errorlevel 1 (
  echo [VideoStudio] Node.js is not installed. Please install Node.js 22+ first.
  pause
  exit /b 1
)

where npm >nul 2>&1
if errorlevel 1 (
  echo [VideoStudio] npm was not found in PATH.
  pause
  exit /b 1
)

if not exist "node_modules\electron\dist\electron.exe" (
  echo [VideoStudio] Installing dependencies...
  call npm install --legacy-peer-deps
  if errorlevel 1 (
    echo [VideoStudio] Failed to install dependencies.
    pause
    exit /b 1
  )
)

set "NEED_BUILD=0"
if /I "%~1"=="--rebuild" set "NEED_BUILD=1"
if not exist "dist\index.html" set "NEED_BUILD=1"
if not exist "dist-electron\main.cjs" set "NEED_BUILD=1"
if not exist "assets\icon.ico" set "NEED_BUILD=1"
if not exist "assets\icon.png" set "NEED_BUILD=1"

if "%NEED_BUILD%"=="1" (
  echo [VideoStudio] Generating icon and building app...
  call npm run build
  if errorlevel 1 (
    echo [VideoStudio] Build failed.
    pause
    exit /b 1
  )
)

if exist "assets\icon.ico" (
  powershell -NoProfile -ExecutionPolicy Bypass -Command "$dir = $env:VIDEOSTUDIO_DIR.TrimEnd('\'); $ws = New-Object -ComObject WScript.Shell; $lnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'VideoStudio.lnk'; $sc = $ws.CreateShortcut($lnk); $exe = Join-Path $dir 'node_modules\electron\dist\electron.exe'; if (Test-Path $exe) { $sc.TargetPath = $exe; $sc.Arguments = ('\"' + $dir + '\"'); } else { $sc.TargetPath = Join-Path $dir 'run.bat'; $sc.WindowStyle = 7; }; $sc.WorkingDirectory = $dir; $sc.IconLocation = Join-Path $dir 'assets\icon.ico'; $sc.Save()" >nul 2>&1
)

if exist "node_modules\electron\dist\electron.exe" (
  start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0"
) else (
  call npx electron .
)

exit /b 0
