@echo off
title GrowFast TSC TE244 Print Bridge Status
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Check-GrowFast-Bridge.ps1"
echo.
pause
