"""Tile download logic — shared by main.py (web UI) and download_tiles.py (CLI)."""

import math
import os
import time
import threading
import urllib.request

TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png"
USER_AGENT = "MeshtasticMapApp/1.0 (offline tile cache)"
REQUEST_DELAY = 0.1   # seconds — polite to OSM servers


def deg2tile(lat: float, lon: float, zoom: int) -> tuple[int, int]:
    lat_r = math.radians(lat)
    n = 2 ** zoom
    x = int((lon + 180.0) / 360.0 * n)
    y = int((1.0 - math.asinh(math.tan(lat_r)) / math.pi) / 2.0 * n)
    return x, y


def tile_range(min_lat, min_lon, max_lat, max_lon, zoom):
    x0, y0 = deg2tile(max_lat, min_lon, zoom)   # NW → smallest y
    x1, y1 = deg2tile(min_lat, max_lon, zoom)   # SE → largest y
    return min(x0, x1), max(x0, x1), min(y0, y1), max(y0, y1)


def count_tiles(min_lat, min_lon, max_lat, max_lon, zooms):
    total = 0
    for z in zooms:
        x0, x1, y0, y1 = tile_range(min_lat, min_lon, max_lat, max_lon, z)
        total += (x1 - x0 + 1) * (y1 - y0 + 1)
    return total


class TileDownload:
    """
    Downloads tiles in a background thread.
    Calls progress_cb(done, total, skipped) periodically.
    Calls done_cb(done, skipped, elapsed) when finished or cancelled.
    """

    def __init__(self, tiles_dir: str, min_lat, min_lon, max_lat, max_lon,
                 zooms: list[int], progress_cb=None, done_cb=None):
        self.tiles_dir = tiles_dir
        self.min_lat = min_lat
        self.min_lon = min_lon
        self.max_lat = max_lat
        self.max_lon = max_lon
        self.zooms = zooms
        self.progress_cb = progress_cb
        self.done_cb = done_cb
        self._cancel = threading.Event()
        self._thread = None

    def start(self):
        self._cancel.clear()
        self._thread = threading.Thread(target=self._run, daemon=True)
        self._thread.start()

    def cancel(self):
        self._cancel.set()

    def is_running(self):
        return self._thread is not None and self._thread.is_alive()

    def _run(self):
        total = count_tiles(
            self.min_lat, self.min_lon, self.max_lat, self.max_lon, self.zooms
        )
        done = skipped = 0
        start = time.time()
        last_report = 0.0

        for z in self.zooms:
            if self._cancel.is_set():
                break
            x0, x1, y0, y1 = tile_range(
                self.min_lat, self.min_lon, self.max_lat, self.max_lon, z
            )
            for x in range(x0, x1 + 1):
                for y in range(y0, y1 + 1):
                    if self._cancel.is_set():
                        break
                    downloaded = self._fetch_tile(z, x, y)
                    if downloaded:
                        done += 1
                        time.sleep(REQUEST_DELAY)
                    else:
                        skipped += 1

                    now = time.time()
                    if self.progress_cb and now - last_report > 0.5:
                        last_report = now
                        self.progress_cb(done, total, skipped)

        elapsed = time.time() - start
        if self.progress_cb:
            self.progress_cb(done, total, skipped)
        if self.done_cb:
            self.done_cb(done, skipped, elapsed, self._cancel.is_set())

    def _fetch_tile(self, z: int, x: int, y: int) -> bool:
        path = os.path.join(self.tiles_dir, str(z), str(x), f"{y}.png")
        if os.path.isfile(path):
            return False
        os.makedirs(os.path.dirname(path), exist_ok=True)
        url = TILE_URL.format(z=z, x=x, y=y)
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                data = resp.read()
            with open(path, "wb") as f:
                f.write(data)
            return True
        except Exception:
            return False
