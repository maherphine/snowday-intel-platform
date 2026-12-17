@echo off
cd /d "%~dp0"
node -e "process.exit(+process.versions.node.split('.')[0] < 24 ? 1 : 0)"
if errorlevel 1 (
 echo Install Node.js 24 or later from https://nodejs.org/
 pause
 exit /b 1
)
node server.mjs --open
if errorlevel 1 pause
