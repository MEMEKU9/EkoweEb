@echo off
chcp 65001 > nul
cd /d "%~dp0"

python -m pip install -r requirements.txt
if errorlevel 1 (
    py -m pip install -r requirements.txt
)

python server.py
if errorlevel 1 (
    py server.py
)

pause
