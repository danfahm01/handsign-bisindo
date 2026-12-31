@echo off
cd /d "%~dp0"
if not exist node_modules call npm install --ignore-scripts
start "" http://localhost:5178
node server.js
pause
