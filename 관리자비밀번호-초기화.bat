@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "NODE=%~dp0.runtime\node.exe"
if not exist "%NODE%" set "NODE=node"
"%NODE%" server.mjs --reset-admin
pause
