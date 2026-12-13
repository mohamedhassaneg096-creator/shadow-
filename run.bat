@echo off
setlocal EnableExtensions
chcp 65001 >nul

set "APP_DIR=%~dp0"
if "%APP_DIR:~-1%"=="\" if not "%APP_DIR:~-2%"==":\" set "APP_DIR=%APP_DIR:~0,-1%"
cd /d "%APP_DIR%"
set "VIDEOSTUDIO_DIR=%APP_DIR%"
set "ELECTRON_RUN_AS_NODE="

REM If running inside the installed Windows package, launch VideoStudio.exe directly
if exist "%APP_DIR%\VideoStudio.exe" (
  start "" /D "%APP_DIR%" "%APP_DIR%\VideoStudio.exe"
  exit /b 0
)

set "PARENT_EXE="
for %%I in ("%APP_DIR%\..\..") do set "PARENT_EXE=%%~fI\VideoStudio.exe"
if defined PARENT_EXE if exist "%PARENT_EXE%" (
  for %%I in ("%APP_DIR%\..\..") do start "" /D "%%~fI" "%PARENT_EXE%"
  exit /b 0
)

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

if not exist "%APP_DIR%\node_modules\electron\dist\electron.exe" (
  if not exist "%APP_DIR%\node_modules\.bin\electron.cmd" (
    echo [VideoStudio] Installing dependencies...
    call npm install --legacy-peer-deps
    if errorlevel 1 (
      echo [VideoStudio] Failed to install dependencies.
      pause
      exit /b 1
    )
  )
)

set "NEED_BUILD=0"
if /I "%~1"=="--rebuild" set "NEED_BUILD=1"
if not exist "%APP_DIR%\dist\index.html" set "NEED_BUILD=1"
if not exist "%APP_DIR%\dist-electron\main.cjs" set "NEED_BUILD=1"
if not exist "%APP_DIR%\assets\icon.ico" set "NEED_BUILD=1"
if not exist "%APP_DIR%\assets\icon.png" set "NEED_BUILD=1"

if "%NEED_BUILD%"=="1" (
  echo [VideoStudio] Generating icon and building app...
  call npm run build
  if errorlevel 1 (
    echo [VideoStudio] Build failed.
    pause
    exit /b 1
  )
)

if exist "%APP_DIR%\assets\icon.ico" (
  powershell -NoProfile -ExecutionPolicy Bypass -Command "$dir = $env:VIDEOSTUDIO_DIR.TrimEnd('\'); $ws = New-Object -ComObject WScript.Shell; $lnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'VideoStudio.lnk'; $sc = $ws.CreateShortcut($lnk); $exe = Join-Path $dir 'node_modules\electron\dist\electron.exe'; if (Test-Path $exe) { $sc.TargetPath = $exe; $sc.Arguments = '.'; } else { $sc.TargetPath = Join-Path $dir 'run.bat'; $sc.WindowStyle = 7; }; $sc.WorkingDirectory = $dir; $sc.IconLocation = Join-Path $dir 'assets\icon.ico'; $sc.Save()" >nul 2>&1
)

if exist "%APP_DIR%\node_modules\electron\dist\electron.exe" (
  start "" /D "%APP_DIR%" "%APP_DIR%\node_modules\electron\dist\electron.exe" .
  if not errorlevel 1 exit /b 0
)

if exist "%APP_DIR%\node_modules\.bin\electron.cmd" (
  start "" /D "%APP_DIR%" "%APP_DIR%\node_modules\.bin\electron.cmd" .
  if not errorlevel 1 exit /b 0
)

call npx electron .
if errorlevel 1 (
  echo [VideoStudio] Failed to launch VideoStudio.
  pause
  exit /b 1
)

exit /b 0
