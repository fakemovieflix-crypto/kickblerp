@echo off
setlocal
cd /d "%~dp0"
title KickBlerp - PC SLOT
echo KickBlerp Clips   /   PC SLOT
echo Open OBS and start Replay Buffer. Close any other KickBlerp agent first.
if not exist "KickBlerp-Agent-SLOT.exe" goto missing
if exist "Get-Tools.exe" (
  echo Checking portable tools. Internet needed on first use.
  "Get-Tools.exe"
  if errorlevel 1 goto failed
)
for %%F in (ffmpeg.exe ffprobe.exe rclone.exe) do if not exist "%%F" goto missing
"KickBlerp-Agent-SLOT.exe" --setup
exit /b
:missing
echo Extract the entire ZIP to a new folder before starting.
:failed
pause
exit /b 1
