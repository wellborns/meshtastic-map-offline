#!/usr/bin/env python3
"""
Meshtastic Map — Flask + Socket.IO web server.
Run:  python main.py   (or double-click run.bat on Windows)
Opens automatically at http://localhost:5000
"""

import os
import sys
import threading
import time
import webbrowser

# ── Dependency check ──────────────────────────────────────────────────────
_MISSING = []
for _pkg, _name in [("flask", "flask"), ("flask_socketio", "flask-socketio"),
                    ("serial", "pyserial"), ("requests", "requests")]:
    try:
        __import__(_pkg)
    except ImportError:
        _MISSING.append(_name)

if _MISSING:
    print("=" * 60)
    print("ERROR: Missing Python packages:")
    for p in _MISSING:
        print(f"  - {p}")
    print("\nFix it by running:\n\n    pip install -r requirements.txt\n")
    print("Then run:  python main.py")
    print("=" * 60)
    sys.exit(1)

from flask import Flask, render_template, send_from_directory, jsonify
from flask_socketio import SocketIO, emit

from src.connection_manager import (
    ConnectionManager, list_serial_ports, scan_ble_devices, _serialise_nodes,
)
from src.assets_manager import assets_present, download_assets, ASSETS_DIR
from src.tile_downloader import TileDownload, count_tiles
from src import database as db

# ── App setup ─────────────────────────────────────────────────────────────
BASE_DIR   = os.path.dirname(os.path.abspath(__file__))
TILES_DIR  = os.path.join(BASE_DIR, "tiles")

app = Flask(__name__, template_folder="templates", static_folder="static")
app.config["SECRET_KEY"] = "meshtastic-map-secret"
socketio = SocketIO(app, async_mode="threading", cors_allowed_origins="*",
                    logger=False, engineio_logger=False)

# ── Global state ──────────────────────────────────────────────────────────
conn: ConnectionManager = None          # set in main()
_active_download: TileDownload | None = None
_download_lock = threading.Lock()

# ── HTTP routes ───────────────────────────────────────────────────────────

@app.route("/")
def index():
    return render_template("index.html")


@app.route("/tiles/<int:z>/<int:x>/<path:y_png>")
def serve_tile(z, x, y_png):
    y = y_png.replace(".png", "")
    tile_dir = os.path.join(TILES_DIR, str(z), str(x))
    fname = f"{y}.png"
    if os.path.isfile(os.path.join(tile_dir, fname)):
        return send_from_directory(tile_dir, fname, mimetype="image/png", max_age=86400)
    # Transparent 1×1 PNG for missing tiles
    EMPTY = bytes([
        0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A,0x00,0x00,0x00,0x0D,
        0x49,0x48,0x44,0x52,0x00,0x00,0x00,0x01,0x00,0x00,0x00,0x01,
        0x08,0x06,0x00,0x00,0x00,0x1F,0x15,0xC4,0x89,0x00,0x00,0x00,
        0x0A,0x49,0x44,0x41,0x54,0x78,0x9C,0x62,0x00,0x01,0x00,0x00,
        0x05,0x00,0x01,0x0D,0x0A,0x2D,0xB4,0x00,0x00,0x00,0x00,0x49,
        0x45,0x4E,0x44,0xAE,0x42,0x60,0x82,
    ])
    return app.response_class(EMPTY, mimetype="image/png")


@app.route("/assets/<path:filename>")
def serve_asset(filename):
    return send_from_directory(ASSETS_DIR, filename, max_age=86400)


@app.route("/api/ports")
def api_ports():
    return jsonify(list_serial_ports())


@app.route("/api/markers")
def api_markers():
    return jsonify(db.load_markers())


@app.route("/api/messages/<channel>")
def api_messages(channel):
    return jsonify(db.load_messages(channel))


@app.route("/api/tile_count")
def api_tile_count():
    from flask import request as req
    try:
        n  = float(req.args["n"])
        s  = float(req.args["s"])
        e  = float(req.args["e"])
        w  = float(req.args["w"])
        z0 = int(req.args["z0"])
        z1 = int(req.args["z1"])
        total = count_tiles(s, w, n, e, list(range(z0, z1 + 1)))
        return jsonify({"count": total})
    except Exception as ex:
        return jsonify({"error": str(ex)}), 400


# ── Socket.IO — connection events ─────────────────────────────────────────

@socketio.on("connect")
def on_connect():
    try:
        is_conn = conn.is_connected() if conn else False
        emit("connection_status", {
            "connected": is_conn,
            "message": "Connected to node" if is_conn else "Not connected",
        })
        if is_conn:
            emit("node_list", {"nodes": _serialise_nodes(conn.get_nodes())})
    except Exception as e:
        emit("connection_status", {"connected": False, "message": f"Server error: {e}"})


@socketio.on("connect_serial")
def on_connect_serial(data):
    conn.connect_serial(data["port"])


@socketio.on("connect_tcp")
def on_connect_tcp(data):
    conn.connect_tcp(data["host"], int(data.get("port", 4403)))


@socketio.on("connect_ble")
def on_connect_ble(data):
    conn.connect_ble(data["address"])


@socketio.on("disconnect_node")
def on_disconnect_node():
    conn.disconnect()


@socketio.on("send_message")
def on_send_message(data):
    text = data.get("text", "").strip()
    channel = int(data.get("channel", 0))
    if not text or not conn.is_connected():
        return
    conn.send_message(text, channel)
    ts = int(time.time())
    my_id = conn.get_my_node_id()
    db.save_message(ts, str(channel), my_id, "Me", text)
    socketio.emit("message_received", {
        "from_id": my_id, "from_name": "Me",
        "channel": str(channel), "text": text, "ts": ts, "own": True,
    })


@socketio.on("scan_ble")
def on_scan_ble():
    emit("ble_scan_status", {"scanning": True})
    devices = scan_ble_devices(timeout=5.0)
    emit("ble_scan_result", {"devices": devices})


# ── Socket.IO — markers ───────────────────────────────────────────────────

@socketio.on("add_marker")
def on_add_marker(data):
    mid = db.save_marker(float(data["lat"]), float(data["lon"]),
                         data.get("label", ""), data.get("color", "#e74c3c"))
    socketio.emit("marker_added", {
        "id": mid, "lat": data["lat"], "lon": data["lon"],
        "label": data.get("label", ""), "color": data.get("color", "#e74c3c"),
    })


@socketio.on("move_marker")
def on_move_marker(data):
    db.update_marker(data["id"], lat=float(data["lat"]), lon=float(data["lon"]))


@socketio.on("update_marker")
def on_update_marker(data):
    db.update_marker(data["id"], label=data.get("label", ""),
                     color=data.get("color", "#e74c3c"))
    socketio.emit("marker_updated", data)


@socketio.on("delete_marker")
def on_delete_marker(data):
    db.delete_marker(data["id"])
    socketio.emit("marker_deleted", {"id": data["id"]})


@socketio.on("refresh_nodes")
def on_refresh_nodes():
    if conn.is_connected():
        emit("node_list", {"nodes": _serialise_nodes(conn.get_nodes())})


# ── Socket.IO — tile download ─────────────────────────────────────────────

@socketio.on("start_tile_download")
def on_start_tile_download(data):
    global _active_download
    with _download_lock:
        if _active_download and _active_download.is_running():
            emit("tile_dl_error", {"message": "A download is already in progress."})
            return
        try:
            min_lat = float(data["s"])
            max_lat = float(data["n"])
            min_lon = float(data["w"])
            max_lon = float(data["e"])
            z0 = int(data["z0"])
            z1 = int(data["z1"])
        except (KeyError, ValueError) as ex:
            emit("tile_dl_error", {"message": f"Bad parameters: {ex}"})
            return

        zooms = list(range(z0, z1 + 1))
        total = count_tiles(min_lat, min_lon, max_lat, max_lon, zooms)
        emit("tile_dl_start", {"total": total})

        def on_progress(done, total, skipped):
            socketio.emit("tile_dl_progress", {
                "done": done, "total": total, "skipped": skipped,
            })

        def on_done(done, skipped, elapsed, cancelled):
            socketio.emit("tile_dl_done", {
                "done": done, "skipped": skipped,
                "elapsed": round(elapsed, 1), "cancelled": cancelled,
            })

        _active_download = TileDownload(
            tiles_dir=TILES_DIR,
            min_lat=min_lat, max_lat=max_lat,
            min_lon=min_lon, max_lon=max_lon,
            zooms=zooms,
            progress_cb=on_progress,
            done_cb=on_done,
        )
        _active_download.start()


@socketio.on("cancel_tile_download")
def on_cancel_tile_download():
    with _download_lock:
        if _active_download and _active_download.is_running():
            _active_download.cancel()


# ── Startup ───────────────────────────────────────────────────────────────

def _open_browser(port: int):
    time.sleep(1.5)
    webbrowser.open(f"http://localhost:{port}")


def _ensure_assets():
    if assets_present():
        return
    print("\nFirst-run: downloading Leaflet map library (~300 KB)...")
    try:
        download_assets(progress_callback=lambda m: print(f"  {m}"))
        print("  Done.\n")
    except Exception as exc:
        print(f"\n  WARNING: Could not download Leaflet assets ({exc})")
        print("  Make sure you have internet access on first run, then restart.\n")


def main():
    global conn

    os.makedirs(TILES_DIR, exist_ok=True)
    db.init_db()
    _ensure_assets()

    conn = ConnectionManager(emit_fn=socketio.emit)

    port = int(os.environ.get("PORT", 5000))
    print(f"\n{'='*50}")
    print(f"  Meshtastic Map  —  ready")
    print(f"  http://localhost:{port}")
    print(f"  Press Ctrl+C to stop")
    print(f"{'='*50}\n")

    threading.Thread(target=_open_browser, args=(port,), daemon=True).start()
    socketio.run(app, host="0.0.0.0", port=port, allow_unsafe_werkzeug=True)


if __name__ == "__main__":
    main()
