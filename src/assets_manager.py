"""Download Leaflet.js, CSS, and Socket.IO to local folders on first run."""

import os

BASE_DIR   = os.path.dirname(os.path.dirname(__file__))
ASSETS_DIR = os.path.join(BASE_DIR, "assets")
STATIC_DIR = os.path.join(BASE_DIR, "static")

LEAFLET_VERSION  = "1.9.4"
SOCKETIO_VERSION = "4.7.5"

_DOWNLOADS = {
    # Leaflet → assets/
    os.path.join(ASSETS_DIR, "leaflet.js"): (
        f"https://unpkg.com/leaflet@{LEAFLET_VERSION}/dist/leaflet.js"
    ),
    os.path.join(ASSETS_DIR, "leaflet.css"): (
        f"https://unpkg.com/leaflet@{LEAFLET_VERSION}/dist/leaflet.css"
    ),
    os.path.join(ASSETS_DIR, "images", "marker-icon.png"): (
        f"https://unpkg.com/leaflet@{LEAFLET_VERSION}/dist/images/marker-icon.png"
    ),
    os.path.join(ASSETS_DIR, "images", "marker-shadow.png"): (
        f"https://unpkg.com/leaflet@{LEAFLET_VERSION}/dist/images/marker-shadow.png"
    ),
    os.path.join(ASSETS_DIR, "images", "marker-icon-2x.png"): (
        f"https://unpkg.com/leaflet@{LEAFLET_VERSION}/dist/images/marker-icon-2x.png"
    ),
    # Socket.IO client → static/  (served as /static/socket.io.min.js)
    os.path.join(STATIC_DIR, "socket.io.min.js"): (
        f"https://cdn.socket.io/{SOCKETIO_VERSION}/socket.io.min.js"
    ),
}

_REQUIRED = [
    os.path.join(ASSETS_DIR, "leaflet.js"),
    os.path.join(ASSETS_DIR, "leaflet.css"),
    os.path.join(STATIC_DIR, "socket.io.min.js"),
]


def assets_present() -> bool:
    return all(os.path.isfile(p) for p in _REQUIRED)


def download_assets(progress_callback=None):
    """
    Download all required front-end assets.
    progress_callback(msg: str) is called with status updates.
    Raises on network error.
    """
    import requests

    os.makedirs(os.path.join(ASSETS_DIR, "images"), exist_ok=True)
    os.makedirs(STATIC_DIR, exist_ok=True)

    for dest, url in _DOWNLOADS.items():
        if os.path.isfile(dest):
            continue
        name = os.path.basename(dest)
        if progress_callback:
            progress_callback(f"Downloading {name}…")
        resp = requests.get(url, timeout=20)
        resp.raise_for_status()
        with open(dest, "wb") as f:
            f.write(resp.content)

    if progress_callback:
        progress_callback("Assets ready.")
