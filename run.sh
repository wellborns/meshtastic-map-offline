#!/usr/bin/env bash
set -e

echo ""
echo " ========================================="
echo "  Meshtastic Map"
echo " ========================================="
echo ""

# Check Python
if ! command -v python3 &>/dev/null; then
    echo " ERROR: python3 is not installed."
    echo ""
    echo " Install it with:"
    echo "   Ubuntu/Debian:  sudo apt install python3 python3-pip"
    echo "   Fedora:         sudo dnf install python3 python3-pip"
    echo "   Arch:           sudo pacman -S python python-pip"
    exit 1
fi

# Check pip / install packages
python3 -c "import flask" 2>/dev/null || {
    echo " Installing required packages (one-time)..."
    python3 -m pip install -r requirements.txt
    echo ""
}

echo " Starting server — browser will open automatically."
echo " Press Ctrl+C to stop."
echo ""

python3 main.py
