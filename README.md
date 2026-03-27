# Meshtastic Map

A desktop/browser app that connects to a Meshtastic mesh radio node and shows live node positions on an **offline** OpenStreetMap, with a full chat sidebar.

**Works on Windows and Linux. Opens in your web browser — no special software needed beyond Python.**

---

## What it does

- Connects to a Meshtastic node via **USB/Serial**, **WiFi/TCP**, or **Bluetooth**
- Displays all mesh nodes on a live map with online/offline status
- **Right-click the map** to drop custom markers — draggable, color-coded, labeled, and saved between sessions
- Sidebar shows **per-channel chat** with history, a node list, and a marker list
- All map tiles stored locally — **works fully offline** once set up

---

## Quick start — Windows (starting from scratch)

### Step 1 — Install Python

1. Open your browser and go to **https://www.python.org/downloads/**
2. Click the big yellow **"Download Python 3.x.x"** button
3. Run the downloaded installer
4. **⚠️ On the first screen, check the box that says "Add python.exe to PATH"** — this is easy to miss!
5. Click **"Install Now"** and wait for it to finish
6. Click **"Close"**

To verify it worked: press `Win + R`, type `cmd`, press Enter, then type:
```
python --version
```
You should see something like `Python 3.12.4`.

### Step 2 — Run the app

1. Open the `Mesh` folder in File Explorer
2. Double-click **`run.bat`**

The first time it runs it will automatically install the required packages (takes ~30–60 seconds). After that it starts immediately.

Your browser will open to **http://localhost:5000** automatically.

> **If your browser doesn't open**, just open it manually and go to `http://localhost:5000`

To stop the server, go back to the command window and press **Ctrl+C**, then close it.

---

## Quick start — Linux

```bash
cd Mesh
bash run.sh
```

Or manually:
```bash
pip3 install -r requirements.txt
python3 main.py
```

---

## Connecting to your Meshtastic node

Click the **Connect** button in the top-right of the sidebar, then choose your method:

### USB / Serial
- Plug the node into USB
- Windows: the port will be something like `COM3` or `COM4` — click **↻ Refresh** if you don't see it
- Linux: typically `/dev/ttyUSB0` or `/dev/ttyACM0`
- Select the port and click **Connect**

> **Linux only** — if you get a "Permission denied" error on the serial port, run:
> ```bash
> sudo usermod -aG dialout $USER
> ```
> Then log out and back in.

### WiFi / TCP
- Your Meshtastic node must be connected to the same WiFi network
- Enter the node's IP address (find it in the Meshtastic phone app under Config → Network)
- Default port is **4403** — leave it unless you changed it
- Click **Connect**

### Bluetooth
- Click **Scan (5 s)** to find nearby BLE devices
- Click your node in the list, then click **Connect**

---

## Pre-downloading map tiles for offline use

The map works without tiles (gray background with outlines), but for a proper offline map you need to download tiles first. Run this once while you have internet:

```bash
# 50 km radius around a location, zoom levels 0–14
python download_tiles.py --lat 37.77 --lon -122.41 --radius 50 --zoom 0-14

# A bounding box (South West North East), zoom 0–15
python download_tiles.py --bbox 51.4 -0.3 51.6 0.1 --zoom 0-15
```

**Windows users:** open Command Prompt (`Win+R` → `cmd`), navigate to the Mesh folder:
```
cd C:\Users\YourName\Downloads\Mesh
python download_tiles.py --lat 37.77 --lon -122.41 --radius 50 --zoom 0-14
```

Tiles are saved to the `tiles/` folder and the app picks them up automatically.

> **Storage guide:**
> | Zoom | Detail | ~Size for city area |
> |------|--------|---------------------|
> | 0–10 | Country/region overview | < 5 MB |
> | 0–12 | Town-level detail | 20–80 MB |
> | 0–14 | Street-level detail | 100–500 MB |
> | 0–16 | Building-level detail | 1–5 GB |
>
> Only download the zoom levels you actually need.
> Please follow [OSM's tile usage policy](https://operations.osmfoundation.org/policies/tiles/).

---

## Using the app

| Action | Result |
|--------|--------|
| **Right-click** the map | Add a custom marker |
| **Drag** a custom marker | Moves it (saved automatically) |
| **Click** a node marker | Shows info popup |
| **Double-click** a node in sidebar | Pans map to that node |
| **Double-click** a marker in sidebar | Pans map to that marker |
| **⊡ Fit all nodes** button | Zooms map to show all nodes + markers |
| Scroll / drag map | Zoom / pan |

---

## Accessing from another device on your network

Because it's a web server, you can open the app from your phone or tablet too:

1. Find your PC's local IP address:
   - Windows: `ipconfig` in Command Prompt, look for `IPv4 Address`
   - Linux: `ip addr` or `hostname -I`
2. On the other device, navigate to `http://192.168.x.x:5000`

---

## File layout

```
Mesh/
├── run.bat               Double-click to start on Windows
├── run.sh                Start script for Linux
├── main.py               Flask web server (entry point)
├── download_tiles.py     Tile downloader utility
├── requirements.txt      Python package list
├── templates/
│   └── index.html        Web UI
├── static/
│   ├── app.js            Frontend JavaScript
│   └── app.css           Styles (dark theme)
├── assets/               Leaflet.js map library (downloaded on first run)
├── tiles/                Map tiles (downloaded via download_tiles.py)
├── data/
│   └── mesh.db           Saved markers + chat history (created automatically)
└── src/
    ├── connection_manager.py   Meshtastic USB/WiFi/BT wrapper
    ├── assets_manager.py       Leaflet asset downloader
    └── database.py             SQLite helpers
```

---

## Troubleshooting

**"python is not recognized"**
→ Python isn't on your PATH. Re-run the Python installer and check "Add python.exe to PATH".

**"No module named flask" or similar**
→ Run: `pip install -r requirements.txt`

**Port 5000 is already in use**
→ Set a different port: `set PORT=5001 && python main.py` (Windows) or `PORT=5001 python3 main.py` (Linux)

**Map shows gray tiles**
→ You haven't downloaded tiles yet for that area. Run `download_tiles.py` or zoom out to a level that has tiles.

**Can't connect via USB (Windows)**
→ Install the CH340 or CP210x driver for your node. Search for your node's USB chip name + "Windows driver".

**Bluetooth doesn't work**
→ Make sure `bleak` installed correctly: `pip install bleak`. BLE requires Windows 10 1903+ or a Linux kernel with BlueZ.
