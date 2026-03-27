@echo off
title Meshtastic Map
color 0B

echo.
echo  =========================================
echo   Meshtastic Map
echo  =========================================
echo.

:: Check if Python is installed
python --version >nul 2>&1
if errorlevel 1 (
    color 0C
    echo  ERROR: Python is not installed or not on your PATH.
    echo.
    echo  1. Go to https://www.python.org/downloads/
    echo  2. Click the big "Download Python" button
    echo  3. Run the installer
    echo  4. IMPORTANT: Check the box "Add python.exe to PATH"
    echo  5. Click "Install Now"
    echo  6. Re-run this file
    echo.
    pause
    exit /b 1
)

:: Check if packages are installed, install if not
python -c "import flask" >nul 2>&1
if errorlevel 1 (
    echo  Installing required packages...
    echo  This only happens once.
    echo.
    python -m pip install -r requirements.txt
    if errorlevel 1 (
        color 0C
        echo.
        echo  ERROR: Package installation failed.
        echo  Try running this command manually:
        echo    pip install -r requirements.txt
        echo.
        pause
        exit /b 1
    )
    echo.
    echo  Packages installed successfully!
    echo.
)

echo  Starting server... your browser will open automatically.
echo  Press Ctrl+C to stop.
echo.

python main.py

pause
