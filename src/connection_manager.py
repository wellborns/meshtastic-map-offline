"""Meshtastic connection manager — USB, WiFi/TCP, Bluetooth."""

import time
import threading

try:
    from pubsub import pub
except ImportError:
    pub = None


class ConnectionManager:
    """
    Wraps a meshtastic Interface and calls emit_fn with Socket.IO events.
    All meshtastic callbacks run on a background thread.
    """

    def __init__(self, emit_fn):
        """
        emit_fn(event, data) — typically socketio.emit, thread-safe via flask-socketio.
        """
        self._emit = emit_fn
        self.interface = None
        self._subscribed = False

    # ------------------------------------------------------------------
    # Connect
    # ------------------------------------------------------------------

    def connect_serial(self, port: str):
        threading.Thread(target=self._safe_connect,
                         args=(self._do_serial, (port,)), daemon=True).start()

    def connect_tcp(self, host: str, port: int = 4403):
        threading.Thread(target=self._safe_connect,
                         args=(self._do_tcp, (host, port)), daemon=True).start()

    def connect_ble(self, address: str):
        threading.Thread(target=self._safe_connect,
                         args=(self._do_ble, (address,)), daemon=True).start()

    def _safe_connect(self, fn, args):
        try:
            self.disconnect(quiet=True)
            fn(*args)
            self._subscribe()
            time.sleep(1.5)
            nodes = self.get_nodes()
            self._emit("node_list", {"nodes": _serialise_nodes(nodes)})
        except Exception as exc:
            self._emit("connection_status", {"connected": False, "message": str(exc)})

    def _do_serial(self, port: str):
        import meshtastic.serial_interface
        self.interface = meshtastic.serial_interface.SerialInterface(devPath=port)
        self._emit("connection_status", {"connected": True, "message": f"USB  {port}"})

    def _do_tcp(self, host: str, port: int):
        import meshtastic.tcp_interface
        self.interface = meshtastic.tcp_interface.TCPInterface(
            hostname=host, portNumber=port)
        self._emit("connection_status",
                   {"connected": True, "message": f"WiFi  {host}:{port}"})

    def _do_ble(self, address: str):
        import meshtastic.ble_interface
        self.interface = meshtastic.ble_interface.BLEInterface(address=address)
        self._emit("connection_status",
                   {"connected": True, "message": f"BLE  {address}"})

    # ------------------------------------------------------------------
    # pubsub callbacks
    # ------------------------------------------------------------------

    def _subscribe(self):
        if pub is None or self._subscribed:
            return
        pub.subscribe(self._on_receive, "meshtastic.receive")
        pub.subscribe(self._on_node_updated, "meshtastic.node.updated")
        self._subscribed = True

    def _unsubscribe(self):
        if pub is None or not self._subscribed:
            return
        for topic, fn in [("meshtastic.receive", self._on_receive),
                           ("meshtastic.node.updated", self._on_node_updated)]:
            try:
                pub.unsubscribe(fn, topic)
            except Exception:
                pass
        self._subscribed = False

    def _on_receive(self, packet, interface):
        try:
            decoded = packet.get("decoded", {})
            if decoded.get("portnum") == "TEXT_MESSAGE_APP":
                text = decoded.get("text", "")
                from_id = str(packet.get("fromId", "?"))
                channel = str(packet.get("channel", 0))
                ts = int(time.time())
                nodes = self.get_nodes()
                node_info = nodes.get(from_id, {})
                user = node_info.get("user", {})
                from_name = (user.get("longName") or user.get("shortName") or from_id)
                self._emit("message_received", {
                    "from_id": from_id,
                    "from_name": from_name,
                    "channel": channel,
                    "text": text,
                    "ts": ts,
                })
        except Exception:
            pass

    def _on_node_updated(self, node, interface):
        try:
            self._emit("node_update", {"node": _serialise_node(node)})
        except Exception:
            pass

    # ------------------------------------------------------------------
    # Actions
    # ------------------------------------------------------------------

    def send_message(self, text: str, channel_index: int = 0):
        if self.interface:
            self.interface.sendText(text, channelIndex=channel_index)

    def get_nodes(self) -> dict:
        if self.interface and self.interface.nodes:
            return dict(self.interface.nodes)
        return {}

    def get_my_node_id(self) -> str:
        try:
            if self.interface and hasattr(self.interface, "myInfo"):
                return str(self.interface.myInfo.get("myNodeNum", ""))
        except Exception:
            pass
        return ""

    def disconnect(self, quiet: bool = False):
        self._unsubscribe()
        if self.interface:
            try:
                self.interface.close()
            except Exception:
                pass
            self.interface = None
            if not quiet:
                self._emit("connection_status",
                           {"connected": False, "message": "Disconnected"})

    def is_connected(self) -> bool:
        return self.interface is not None


# ------------------------------------------------------------------
# Node serialisation helpers
# ------------------------------------------------------------------

_ONLINE_THRESHOLD = 15 * 60  # 15 minutes


def _serialise_node(info: dict) -> dict:
    pos = info.get("position", {})
    lat = pos.get("latitude") or (pos.get("latitudeI", 0) / 1e7)
    lon = pos.get("longitude") or (pos.get("longitudeI", 0) / 1e7)

    user = info.get("user", {})
    node_id = str(info.get("num") or info.get("id", ""))
    name = user.get("longName") or user.get("shortName") or node_id

    metrics = info.get("deviceMetrics", {})
    battery = int(metrics.get("batteryLevel", -1))
    snr = round(float(info.get("snr", 0)), 1)
    hops = int(info.get("hopsAway", 0))
    last_heard = info.get("lastHeard", 0)
    online = (time.time() - last_heard) < _ONLINE_THRESHOLD if last_heard else False

    lh_str = (time.strftime("%Y-%m-%d %H:%M", time.localtime(last_heard))
              if last_heard else "unknown")

    return {
        "id": node_id,
        "name": name,
        "lat": lat,
        "lon": lon,
        "snr": snr,
        "battery": battery,
        "hops": hops,
        "last_heard": lh_str,
        "online": online,
        "has_position": bool(lat or lon),
    }


def _serialise_nodes(nodes: dict) -> list:
    return [_serialise_node(v) for v in nodes.values() if v]


# ------------------------------------------------------------------
# Hardware discovery helpers (run synchronously, called from routes)
# ------------------------------------------------------------------

def list_serial_ports() -> list[str]:
    try:
        import serial.tools.list_ports as lp
        return [p.device for p in lp.comports()]
    except Exception:
        return []


def scan_ble_devices(timeout: float = 5.0) -> list[dict]:
    try:
        import asyncio
        from bleak import BleakScanner

        async def _scan():
            devices = await BleakScanner.discover(timeout=timeout)
            return [{"address": d.address, "name": d.name or d.address}
                    for d in devices]

        return asyncio.run(_scan())
    except Exception:
        return []
