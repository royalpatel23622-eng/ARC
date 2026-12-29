@echo off
title ARC 2.0 Local Personal Beta
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-arc-beta.ps1" -OpenBrowser
if %ERRORLEVEL% NEQ 0 (
  echo.
  echo ARC 2.0 failed to start cleanly. Review the error above and .arc-data\logs\.
  pause
)
