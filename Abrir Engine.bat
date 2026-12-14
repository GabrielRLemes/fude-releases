@echo off
setlocal
cd /d "%~dp0engine" || goto erro
call npm.cmd run app
if not errorlevel 1 exit /b 0
:erro
pause
exit /b 1
