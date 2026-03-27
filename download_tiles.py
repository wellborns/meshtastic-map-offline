#!/usr/bin/env python3
"""
Tile downloader — pre-fetch OpenStreetMap tiles for offline use.

Usage examples:
    # Download tiles for a 50 km radius around a point, zoom 0-14
    python download_tiles.py --lat 37.77 --lon -122.41 --radius 50 --zoom 0-14

    # Download a bounding box
    python download_tiles.py --bbox 51.4 -0.3 51.6 0.1 --zoom 0-15

    # Resume an interrupted download (skips existing tiles)
    python download_tiles.py --lat 37.77 --lon -122.41 --radius 50 --zoom 0-14

Tiles are saved to:  tiles/{z}/{x}/{y}.png
Tile source:         https://tile.openstreetmap.org/{z}/{x}/{y}.png

Be respectful of OSM's tile usage policy:
  https://operations.osmfoundation.org/policies/tiles/
"""

import argparse
import math
import os
import sys
import time
import urllib.request
from pathlib import Path

TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png"
TILES_DIR = Path(__file__).parent / "tiles"
USER_AGENT = "MeshtasticMapApp/1.0 (offline tile downloader)"
REQUEST_DELAY = 0.1   # seconds between requests — be polite to OSM


# --------------------------------------------------------------------------
# Geo math
# --------------------------------------------------------------------------

def deg2tile(lat_deg: float, lon_deg: float, zoom: int) -> tuple[int, int]:
    lat_r = math.radians(lat_deg)
    n = 2 ** zoom
    x = int((lon_deg + 180.0) / 360.0 * n)
    y = int((1.0 - math.asinh(math.tan(lat_r)) / math.pi) / 2.0 * n)
    return x, y


def tile2deg(x: int, y: int, zoom: int) -> tuple[float, float]:
    n = 2 ** zoom
    lon = x / n * 360.0 - 180.0
    lat = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / n))))
    return lat, lon


def radius_to_bbox(lat: float, lon: float, radius_km: float):
    """Return (min_lat, min_lon, max_lat, max_lon) for a circle."""
    d = radius_km / 6371.0  # angular distance in radians
    min_lat = lat - math.degrees(d)
    max_lat = lat + math.degrees(d)
    delta_lon = math.degrees(math.asin(math.sin(d) / math.cos(math.radians(lat))))
    min_lon = lon - delta_lon
    max_lon = lon + delta_lon
    return min_lat, min_lon, max_lat, max_lon


def tile_range(min_lat, min_lon, max_lat, max_lon, zoom):
    """Return (x_min, x_max, y_min, y_max) tile range for the bbox."""
    x0, y0 = deg2tile(max_lat, min_lon, zoom)  # NW corner → smallest y
    x1, y1 = deg2tile(min_lat, max_lon, zoom)  # SE corner → largest y
    return min(x0, x1), max(x0, x1), min(y0, y1), max(y0, y1)


# --------------------------------------------------------------------------
# Download
# --------------------------------------------------------------------------

def count_tiles(min_lat, min_lon, max_lat, max_lon, zooms):
    total = 0
    for z in zooms:
        x0, x1, y0, y1 = tile_range(min_lat, min_lon, max_lat, max_lon, z)
        total += (x1 - x0 + 1) * (y1 - y0 + 1)
    return total


def download_tile(z: int, x: int, y: int) -> bool:
    path = TILES_DIR / str(z) / str(x) / f"{y}.png"
    if path.exists():
        return False  # already cached
    path.parent.mkdir(parents=True, exist_ok=True)
    url = TILE_URL.format(z=z, x=x, y=y)
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = resp.read()
        path.write_bytes(data)
        return True
    except Exception as exc:
        print(f"\n  WARN: failed {url}: {exc}")
        return False


def download_region(min_lat, min_lon, max_lat, max_lon, zooms, verbose=True):
    total = count_tiles(min_lat, min_lon, max_lat, max_lon, zooms)
    if verbose:
        print(f"Tiles to download (may skip cached): {total}")

    done = skipped = errors = 0
    start = time.time()

    for z in zooms:
        x0, x1, y0, y1 = tile_range(min_lat, min_lon, max_lat, max_lon, z)
        nx = x1 - x0 + 1
        ny = y1 - y0 + 1
        if verbose:
            print(f"\nZoom {z}: {nx}×{ny} = {nx*ny} tiles")

        for x in range(x0, x1 + 1):
            for y in range(y0, y1 + 1):
                downloaded = download_tile(z, x, y)
                if downloaded:
                    done += 1
                    time.sleep(REQUEST_DELAY)
                else:
                    skipped += 1
                total_done = done + skipped
                if verbose and total_done % 50 == 0:
                    elapsed = time.time() - start
                    rate = done / elapsed if elapsed > 0 else 0
                    pct = total_done / total * 100
                    print(
                        f"  {pct:.1f}% — {total_done}/{total} "
                        f"({done} new, {skipped} cached, {rate:.1f} dl/s)",
                        end="\r", flush=True,
                    )

    elapsed = time.time() - start
    print(
        f"\nDone. {done} downloaded, {skipped} already cached, "
        f"{errors} errors  ({elapsed:.1f}s)"
    )


# --------------------------------------------------------------------------
# CLI
# --------------------------------------------------------------------------

def parse_zoom(s: str) -> list[int]:
    """Parse '0-14' or '10' into a list of zoom levels."""
    if "-" in s:
        lo, hi = s.split("-", 1)
        return list(range(int(lo), int(hi) + 1))
    return [int(s)]


def main():
    p = argparse.ArgumentParser(
        description="Download OSM tiles for offline use.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=__doc__,
    )
    p.add_argument("--lat", type=float, help="Center latitude")
    p.add_argument("--lon", type=float, help="Center longitude")
    p.add_argument("--radius", type=float, default=25,
                   help="Radius in km around center (default: 25)")
    p.add_argument("--bbox", nargs=4, type=float, metavar=("S", "W", "N", "E"),
                   help="Bounding box: min_lat min_lon max_lat max_lon")
    p.add_argument("--zoom", default="0-14",
                   help="Zoom range e.g. '0-14' or single level '12' (default: 0-14)")
    args = p.parse_args()

    if args.bbox:
        min_lat, min_lon, max_lat, max_lon = args.bbox
    elif args.lat is not None and args.lon is not None:
        min_lat, min_lon, max_lat, max_lon = radius_to_bbox(
            args.lat, args.lon, args.radius
        )
    else:
        p.error("Provide --lat/--lon or --bbox")
        return

    zooms = parse_zoom(args.zoom)
    print(f"Region: lat [{min_lat:.4f}, {max_lat:.4f}]  "
          f"lon [{min_lon:.4f}, {max_lon:.4f}]")
    print(f"Zooms:  {zooms[0]}–{zooms[-1]}")

    # Warn about large downloads
    total = count_tiles(min_lat, min_lon, max_lat, max_lon, zooms)
    print(f"Estimated tiles: {total:,}")
    if total > 5000:
        ans = input(f"That's {total:,} tiles — this may take a while. Continue? [y/N] ")
        if ans.strip().lower() != "y":
            print("Aborted.")
            return

    download_region(min_lat, min_lon, max_lat, max_lon, zooms)


if __name__ == "__main__":
    main()
