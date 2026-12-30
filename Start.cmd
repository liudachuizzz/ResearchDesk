@echo off
setlocal
cd /d "%~dp0"
if not defined RESEARCHDESK_HOME set "RESEARCHDESK_HOME=%CD%\..\ResearchDeskData"
set "TEMP=%RESEARCHDESK_HOME%\tmp"
set "TMP=%TEMP%"
set "PIP_CACHE_DIR=%RESEARCHDESK_HOME%\cache\pip"
set "npm_config_cache=%RESEARCHDESK_HOME%\cache\npm"
set "HF_HOME=%RESEARCHDESK_HOME%\cache\hf"
set "PYTHONUTF8=1"
if not exist "%TEMP%" mkdir "%TEMP%" || goto failed
if not exist ".venv\Scripts\python.exe" goto setup
:check
".venv\Scripts\python.exe" scripts\check_install.py
if errorlevel 3 goto packages
if errorlevel 2 goto frontend
if errorlevel 1 goto rebuild
goto launch
:setup
echo Creating a local Python environment...
where python >nul 2>nul || goto nopython
python -m venv .venv || goto failed
:packages
set "RD_DEPS=requirements.lock"
".venv\Scripts\python.exe" -c "import sys;sys.exit(sys.version_info[:2] != (3,13))"
if errorlevel 1 set "RD_DEPS=requirements.txt"
".venv\Scripts\python.exe" -m pip install -r "%RD_DEPS%" || goto failed
echo ready> ".venv\rd-ready"
if exist "dist\index.html" goto check
:frontend
where npm >nul 2>nul || goto nonode
call npm ci || goto failed
:rebuild
where npm >nul 2>nul || goto nonode
call npm run build || goto failed
:launch
set "RD_OPEN=--open"
if /I "%~1"=="--no-open" set "RD_OPEN="
".venv\Scripts\python.exe" -m server %RD_OPEN% || goto failed
exit /b 0
:nopython
echo Install Python 3.11-3.13 and make it available on PATH.
goto failed
:nonode
echo Install Node.js 22.13+ or 24 and restart.
:failed
echo ResearchDesk could not start. See the messages above.
pause
exit /b 1
