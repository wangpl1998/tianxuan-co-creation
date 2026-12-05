@echo off
cd /d "%~dp0"
echo Open http://127.0.0.1:4173 in your browser.
echo DeepSeek mode configured in .env. Close this window to stop.
node run-local.mjs
pause
