"""SQLite persistence for custom markers and chat messages."""

import sqlite3
import os
import uuid
from typing import Optional

DB_PATH = os.path.join(os.path.dirname(os.path.dirname(__file__)), "data", "mesh.db")


def _get_conn() -> sqlite3.Connection:
    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    with _get_conn() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS custom_markers (
                id      TEXT PRIMARY KEY,
                lat     REAL NOT NULL,
                lon     REAL NOT NULL,
                label   TEXT DEFAULT '',
                color   TEXT DEFAULT '#e74c3c',
                notes   TEXT DEFAULT ''
            );

            CREATE TABLE IF NOT EXISTS messages (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                ts          INTEGER NOT NULL,
                channel     TEXT NOT NULL DEFAULT '0',
                from_id     TEXT NOT NULL,
                from_name   TEXT NOT NULL DEFAULT '',
                text        TEXT NOT NULL
            );
            """
        )


# ---------- Custom markers ----------

def load_markers() -> list[dict]:
    with _get_conn() as conn:
        rows = conn.execute("SELECT * FROM custom_markers").fetchall()
    return [dict(r) for r in rows]


def save_marker(lat: float, lon: float, label: str = "",
                color: str = "#e74c3c", notes: str = "") -> str:
    marker_id = str(uuid.uuid4())
    with _get_conn() as conn:
        conn.execute(
            "INSERT INTO custom_markers (id, lat, lon, label, color, notes) VALUES (?,?,?,?,?,?)",
            (marker_id, lat, lon, label, color, notes),
        )
    return marker_id


def update_marker(marker_id: str, **kwargs):
    allowed = {"lat", "lon", "label", "color", "notes"}
    updates = {k: v for k, v in kwargs.items() if k in allowed}
    if not updates:
        return
    cols = ", ".join(f"{k}=?" for k in updates)
    with _get_conn() as conn:
        conn.execute(
            f"UPDATE custom_markers SET {cols} WHERE id=?",
            (*updates.values(), marker_id),
        )


def delete_marker(marker_id: str):
    with _get_conn() as conn:
        conn.execute("DELETE FROM custom_markers WHERE id=?", (marker_id,))


# ---------- Messages ----------

def save_message(ts: int, channel: str, from_id: str, from_name: str, text: str):
    with _get_conn() as conn:
        conn.execute(
            "INSERT INTO messages (ts, channel, from_id, from_name, text) VALUES (?,?,?,?,?)",
            (ts, channel, from_id, from_name, text),
        )


def load_messages(channel: str, limit: int = 200) -> list[dict]:
    with _get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM messages WHERE channel=? ORDER BY ts DESC LIMIT ?",
            (channel, limit),
        ).fetchall()
    return [dict(r) for r in reversed(rows)]
