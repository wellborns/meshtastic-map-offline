'use strict';

/* =========================================================================
   PART 1 — UI STATE & HELPERS
   No external dependencies. Runs as soon as the script is parsed.
   ========================================================================= */

var isConnected  = false;
var socket       = null;   // set in Part 3 after socket.io loads
var map          = null;   // set in Part 2 after DOMContentLoaded
var nodeMarkers  = {};
var customMarkers = {};
var allNodes     = {};
var allMarkers   = {};
var myNodeId     = null;
var chatChannels = {};
var ctxLatLng    = null;
var currentMethod = 'usb';
var bleDevices   = [];
var selectedColor = '#e74c3c';
var editMarkerId  = null;
var drawMode      = false;
var drawStart     = null;
var drawRect      = null;
var downloadBounds = null;

var COLORS = [
  { hex: '#e74c3c', name: 'Red'    },
  { hex: '#e67e22', name: 'Orange' },
  { hex: '#f9e2af', name: 'Yellow' },
  { hex: '#a6e3a1', name: 'Green'  },
  { hex: '#89b4fa', name: 'Blue'   },
  { hex: '#9b59b6', name: 'Purple' },
  { hex: '#94e2d5', name: 'Teal'   },
  { hex: '#cdd6f4', name: 'White'  },
];

var ZOOM_PRESETS = [
  { label: 'Overview (0–10)',  z0: 0, z1: 10 },
  { label: 'Town (0–12)',      z0: 0, z1: 12 },
  { label: 'Street (0–14)',    z0: 0, z1: 14 },
  { label: 'Detail (0–16)',    z0: 0, z1: 16 },
  { label: 'Custom…',          z0: 0, z1: 14, custom: true },
];

/* ── Helpers ────────────────────────────────────────────────────────── */
function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g,'&amp;').replace(/</g,'&lt;')
    .replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function $(id) { return document.getElementById(id); }

function showModal(id)  { $(id).classList.add('open'); }
function hideModal(id)  { $(id).classList.remove('open'); }

function setStatus(connected, message) {
  isConnected = !!connected;
  var dot  = $('status-dot');
  var text = $('status-text');
  var btn  = $('connect-btn');
  if (!dot || !text || !btn) return;
  dot.className = 'dot ' + (connected ? 'online' : 'offline');
  text.textContent = message || (connected ? 'Connected' : 'Not connected');
  btn.textContent  = connected ? 'Disconnect' : 'Connect';
  btn.style.background = connected ? 'var(--red)' : 'var(--blue)';
}

/* =========================================================================
   PART 2 — DOM EVENT LISTENERS
   Attached on DOMContentLoaded — does NOT need socket.io or Leaflet.
   ========================================================================= */

document.addEventListener('DOMContentLoaded', function () {

  /* ── Connect button ─────────────────────────────────────────────── */
  var connectBtn = $('connect-btn');
  if (connectBtn) {
    connectBtn.addEventListener('click', function () {
      if (isConnected) {
        socketEmit('disconnect_node', {});
      } else {
        openConnectModal();
      }
    });
  }

  /* ── Connect modal ──────────────────────────────────────────────── */
  function openConnectModal() {
    showModal('connect-modal');
    // Fetch available serial ports from the server
    fetch('/api/ports')
      .then(function (r) { return r.json(); })
      .then(function (ports) {
        var sel = $('port-select');
        if (!sel) return;
        sel.innerHTML = ports.length
          ? ports.map(function (p) {
              return '<option value="' + esc(p) + '">' + esc(p) + '</option>';
            }).join('')
          : '<option value="">-- No ports found --</option>';
      })
      .catch(function () {
        var sel = $('port-select');
        if (sel) sel.innerHTML = '<option value="">-- Could not load ports --</option>';
      });
  }

  $('modal-cancel') && $('modal-cancel').addEventListener('click', function () {
    hideModal('connect-modal');
  });

  $('connect-modal') && $('connect-modal').addEventListener('click', function (e) {
    if (e.target === this) hideModal('connect-modal');
  });

  /* Method selector (USB / WiFi / BLE) */
  document.querySelectorAll('.method-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      currentMethod = btn.dataset.method;
      document.querySelectorAll('.method-btn').forEach(function (b) {
        b.classList.toggle('active', b === btn);
      });
      document.querySelectorAll('.method-page').forEach(function (p) {
        p.classList.toggle('active', p.dataset.method === currentMethod);
      });
    });
  });

  $('refresh-ports') && $('refresh-ports').addEventListener('click', function () {
    fetch('/api/ports')
      .then(function (r) { return r.json(); })
      .then(function (ports) {
        var sel = $('port-select');
        if (!sel) return;
        sel.innerHTML = ports.length
          ? ports.map(function (p) {
              return '<option value="' + esc(p) + '">' + esc(p) + '</option>';
            }).join('')
          : '<option value="">-- No ports found --</option>';
      });
  });

  $('scan-ble') && $('scan-ble').addEventListener('click', function () {
    bleDevices = [];
    $('ble-list').innerHTML =
      '<div class="ble-item"><span class="spinner"></span> Scanning (5 s)…</div>';
    $('scan-ble').disabled = true;
    socketEmit('scan_ble', {});
  });

  $('modal-connect') && $('modal-connect').addEventListener('click', function () {
    if (!socket) {
      alert('Not connected to server. Make sure the app is running and refresh the page.');
      return;
    }
    if (currentMethod === 'usb') {
      var port = $('port-select') && $('port-select').value;
      if (!port) { alert('Select a serial port first.'); return; }
      socketEmit('connect_serial', { port: port });
    } else if (currentMethod === 'wifi') {
      var host = $('wifi-host') && $('wifi-host').value.trim();
      var port2 = parseInt($('wifi-port') && $('wifi-port').value) || 4403;
      if (!host) { alert('Enter the node IP address.'); return; }
      socketEmit('connect_tcp', { host: host, port: port2 });
    } else {
      var addr = $('ble-addr') && $('ble-addr').value.trim();
      if (!addr) { alert('Select or enter a BLE address.'); return; }
      socketEmit('connect_ble', { address: addr });
    }
    hideModal('connect-modal');
  });

  /* ── Context menu ───────────────────────────────────────────────── */
  $('ctx-add-marker') && $('ctx-add-marker').addEventListener('click', function () {
    $('ctx-menu').style.display = 'none';
    if (ctxLatLng) openAddMarkerModal(ctxLatLng.lat, ctxLatLng.lng);
  });

  /* ── Add marker modal ───────────────────────────────────────────── */
  function openAddMarkerModal(lat, lon) {
    selectedColor = '#e74c3c';
    $('marker-lat-lon').textContent = lat.toFixed(6) + ', ' + lon.toFixed(6);
    $('marker-label').value = '';
    $('marker-lat-hidden').value = lat;
    $('marker-lon-hidden').value = lon;
    renderSwatches('add-color-row', function (c) { selectedColor = c; }, selectedColor);
    showModal('add-marker-modal');
    setTimeout(function () { $('marker-label') && $('marker-label').focus(); }, 60);
  }

  $('add-marker-save') && $('add-marker-save').addEventListener('click', function () {
    var lat   = parseFloat($('marker-lat-hidden').value);
    var lon   = parseFloat($('marker-lon-hidden').value);
    var label = $('marker-label').value.trim();
    socketEmit('add_marker', { lat: lat, lon: lon, label: label, color: selectedColor });
    hideModal('add-marker-modal');
  });

  $('marker-label') && $('marker-label').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') $('add-marker-save') && $('add-marker-save').click();
  });

  $('add-marker-cancel') && $('add-marker-cancel').addEventListener('click', function () {
    hideModal('add-marker-modal');
  });
  $('add-marker-modal') && $('add-marker-modal').addEventListener('click', function (e) {
    if (e.target === this) hideModal('add-marker-modal');
  });

  /* ── Edit marker modal ──────────────────────────────────────────── */
  window.openEditMarkerModal = function (id) {
    editMarkerId = id;
    var m = allMarkers[id] || {};
    selectedColor = m.color || '#e74c3c';
    $('edit-marker-label').value = m.label || '';
    renderSwatches('edit-color-row', function (c) { selectedColor = c; }, selectedColor);
    showModal('edit-marker-modal');
    setTimeout(function () { $('edit-marker-label') && $('edit-marker-label').focus(); }, 60);
  };

  $('edit-marker-save') && $('edit-marker-save').addEventListener('click', function () {
    if (!editMarkerId) return;
    var label = $('edit-marker-label').value.trim();
    socketEmit('update_marker', { id: editMarkerId, label: label, color: selectedColor });
    hideModal('edit-marker-modal');
    editMarkerId = null;
  });
  $('edit-marker-label') && $('edit-marker-label').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') $('edit-marker-save') && $('edit-marker-save').click();
  });
  $('edit-marker-cancel') && $('edit-marker-cancel').addEventListener('click', function () {
    hideModal('edit-marker-modal');
    editMarkerId = null;
  });
  $('edit-marker-modal') && $('edit-marker-modal').addEventListener('click', function (e) {
    if (e.target === this) { hideModal('edit-marker-modal'); editMarkerId = null; }
  });

  /* ── Tile download modal ────────────────────────────────────────── */
  $('dl-btn') && $('dl-btn').addEventListener('click', function () {
    if (!map) { alert('Map not available. Leaflet may not have loaded yet.'); return; }
    if (drawMode) {
      exitDrawMode();
      if (drawRect) { map.removeLayer(drawRect); drawRect = null; }
    } else {
      enterDrawMode();
    }
  });

  $('dl-zoom-preset') && $('dl-zoom-preset').addEventListener('change', function () {
    updateDlZoomInputs();
    updateDlEstimate();
  });
  $('dl-z0') && $('dl-z0').addEventListener('input', updateDlEstimate);
  $('dl-z1') && $('dl-z1').addEventListener('input', updateDlEstimate);

  $('dl-start-btn') && $('dl-start-btn').addEventListener('click', function () {
    if (!downloadBounds) return;
    var z0 = parseInt($('dl-z0').value);
    var z1 = parseInt($('dl-z1').value);
    socketEmit('start_tile_download', {
      n: downloadBounds.getNorth(), s: downloadBounds.getSouth(),
      e: downloadBounds.getEast(),  w: downloadBounds.getWest(),
      z0: Math.min(z0, z1), z1: Math.max(z0, z1),
    });
    hideModal('tile-dl-modal');
    showDownloadProgress();
  });

  $('dl-cancel-btn') && $('dl-cancel-btn').addEventListener('click', function () {
    hideModal('tile-dl-modal');
    if (drawRect && map) { map.removeLayer(drawRect); drawRect = null; }
  });

  $('dl-cancel-prog') && $('dl-cancel-prog').addEventListener('click', function () {
    socketEmit('cancel_tile_download', {});
  });

  $('fit-btn') && $('fit-btn').addEventListener('click', function () {
    if (!map) return;
    var latlngs = []
      .concat(Object.values(nodeMarkers).map(function (m) { return m.getLatLng(); }))
      .concat(Object.values(customMarkers).map(function (m) { return m.getLatLng(); }));
    if (latlngs.length) map.fitBounds(L.latLngBounds(latlngs).pad(0.12));
  });

  /* ── Location search ─────────────────────────────────────────────── */
  var locationMarker = null;

  function goToLatLon(lat, lon, zoom) {
    if (!map) return;
    zoom = zoom || Math.max(map.getZoom(), 13);
    map.setView([lat, lon], zoom);
    if (locationMarker) map.removeLayer(locationMarker);
    locationMarker = L.circleMarker([lat, lon], {
      radius: 8, color: '#89b4fa', fillColor: '#89b4fa',
      fillOpacity: 0.5, weight: 2,
    }).addTo(map).bindPopup(lat.toFixed(5) + ', ' + lon.toFixed(5)).openPopup();
  }

  function parseLatLon(str) {
    // Accepts: "51.5, -0.1"  "51.5 -0.1"  "51.5,-0.1"  "51°30'N 0°7'W" (decimal only)
    var m = str.trim().match(/^([+-]?\d+(?:\.\d+)?)[,\s]+([+-]?\d+(?:\.\d+)?)$/);
    if (m) {
      var lat = parseFloat(m[1]), lon = parseFloat(m[2]);
      if (lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) return { lat: lat, lon: lon };
    }
    return null;
  }

  function doLocationSearch() {
    var raw = ($('location-input').value || '').trim();
    if (!raw) return;

    var coords = parseLatLon(raw);
    if (coords) { goToLatLon(coords.lat, coords.lon); return; }

    // Fall back to Nominatim (requires internet)
    var url = 'https://nominatim.openstreetmap.org/search?q=' +
      encodeURIComponent(raw) + '&format=json&limit=1';
    $('location-go').textContent = '…';
    fetch(url, { headers: { 'Accept-Language': 'en' } })
      .then(function (r) { return r.json(); })
      .then(function (results) {
        $('location-go').textContent = '→';
        if (!results.length) { alert('Location not found: ' + raw); return; }
        goToLatLon(parseFloat(results[0].lat), parseFloat(results[0].lon), 13);
        $('location-input').value = results[0].display_name;
      })
      .catch(function () {
        $('location-go').textContent = '→';
        alert('Address search requires an internet connection.\nTry entering coordinates: lat, lon');
      });
  }

  $('location-go') && $('location-go').addEventListener('click', doLocationSearch);

  $('location-input') && $('location-input').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') doLocationSearch();
  });

  $('location-gps') && $('location-gps').addEventListener('click', function () {
    if (!navigator.geolocation) { alert('Geolocation is not supported by your browser.'); return; }
    $('location-gps').textContent = '…';
    navigator.geolocation.getCurrentPosition(
      function (pos) {
        $('location-gps').textContent = '⊕';
        var lat = pos.coords.latitude, lon = pos.coords.longitude;
        $('location-input').value = lat.toFixed(6) + ', ' + lon.toFixed(6);
        goToLatLon(lat, lon, 15);
      },
      function () {
        $('location-gps').textContent = '⊕';
        alert('Could not get GPS location. Check browser permissions.');
      }
    );
  });

  /* ── Tab system ─────────────────────────────────────────────────── */
  document.querySelectorAll('.tab').forEach(function (t) {
    t.addEventListener('click', function () { activateTab(t.dataset.tab); });
  });

  /* ── Keyboard: Escape closes modals ─────────────────────────────── */
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    document.querySelectorAll('.modal-overlay.open').forEach(function (m) {
      m.classList.remove('open');
    });
    $('ctx-menu').style.display = 'none';
    if (drawMode) {
      exitDrawMode();
      if (drawRect && map) { map.removeLayer(drawRect); drawRect = null; }
    }
  });

  /* ── Load saved data from server ────────────────────────────────── */
  fetch('/api/messages/0')
    .then(function (r) { return r.json(); })
    .then(function (msgs) {
      if (!msgs.length) return;
      ensureChannel('0');
      msgs.forEach(function (m) {
        appendMessage('0', m.from_name || m.from_id, m.text, m.ts, false);
      });
    }).catch(function () {});

  fetch('/api/markers')
    .then(function (r) { return r.json(); })
    .then(function (markers) {
      markers.forEach(function (m) {
        allMarkers[m.id] = m;
        addCustomMarkerToMap(m.id, m.lat, m.lon, m.label, m.color);
      });
      renderMarkerList();
    }).catch(function () {});

  /* ── Init Leaflet map ───────────────────────────────────────────── */
  if (typeof L !== 'undefined') {
    initLeafletMap();
  } else {
    $('map').innerHTML =
      '<div style="display:flex;align-items:center;justify-content:center;height:100%;' +
      'color:#f38ba8;font-size:14px;text-align:center;padding:30px;flex-direction:column;gap:12px">' +
      '<div style="font-size:28px">⚠️</div>' +
      '<div><strong>Map library not loaded.</strong><br><br>' +
      'On first run the server downloads Leaflet from the internet.<br>' +
      'Check the terminal window for errors, then <a href="/" style="color:#89b4fa">refresh</a>.</div>' +
      '</div>';
  }

}); // end DOMContentLoaded

/* =========================================================================
   PART 3 — SOCKET.IO
   Set up after all scripts have loaded (window load).
   If socket.io failed to load, socketEmit() is a no-op and the UI
   still works (modals open, tabs switch, etc.).
   ========================================================================= */

window.addEventListener('load', function () {

  if (typeof io === 'undefined') {
    console.warn('socket.io not loaded — check /static/socket.io.min.js');
    setStatus(false, 'Server link unavailable — refresh page');
    return;
  }

  socket = io({ transports: ['websocket', 'polling'] });

  socket.on('connect', function () {
    console.log('Socket.IO connected');
  });

  socket.on('connect_error', function (err) {
    console.warn('Socket.IO error:', err.message);
  });

  socket.on('connection_status', function (data) {
    setStatus(data.connected, data.message);
  });

  socket.on('node_list', function (data) {
    allNodes = {};
    data.nodes.forEach(function (n) { allNodes[n.id] = n; });
    Object.values(allNodes).forEach(updateNodeMarker);
    renderNodeList();
  });

  socket.on('node_update', function (data) {
    allNodes[data.node.id] = data.node;
    updateNodeMarker(data.node);
    renderNodeList();
  });

  socket.on('message_received', function (data) {
    appendMessage(data.channel, data.from_name, data.text, data.ts, !!data.own);
  });

  socket.on('ble_scan_result', function (data) {
    bleDevices = data.devices;
    var scanBtn = $('scan-ble');
    if (scanBtn) scanBtn.disabled = false;
    var list = $('ble-list');
    if (!list) return;
    if (!bleDevices.length) {
      list.innerHTML = '<div class="ble-item" style="color:var(--fg3)">No devices found</div>';
      return;
    }
    list.innerHTML = bleDevices.map(function (d, i) {
      return '<div class="ble-item" data-idx="' + i + '">' +
        esc(d.name) + '  <span style="color:var(--fg3)">' + esc(d.address) + '</span></div>';
    }).join('');
    list.querySelectorAll('.ble-item').forEach(function (item) {
      item.addEventListener('click', function () {
        var dev = bleDevices[parseInt(item.dataset.idx)];
        $('ble-addr').value = dev.address;
        list.querySelectorAll('.ble-item').forEach(function (i) { i.classList.remove('selected'); });
        item.classList.add('selected');
      });
    });
  });

  socket.on('marker_added', function (data) {
    allMarkers[data.id] = data;
    addCustomMarkerToMap(data.id, data.lat, data.lon, data.label, data.color);
    renderMarkerList();
  });

  socket.on('marker_updated', function (data) {
    if (allMarkers[data.id]) {
      allMarkers[data.id].label = data.label;
      allMarkers[data.id].color = data.color;
    }
    if (customMarkers[data.id]) {
      customMarkers[data.id].setIcon(pinIcon(data.color));
      customMarkers[data.id].setPopupContent(markerPopupHtml(data.id, data.label));
    }
    renderMarkerList();
  });

  socket.on('marker_deleted', function (data) {
    if (customMarkers[data.id]) {
      if (map) map.removeLayer(customMarkers[data.id]);
      delete customMarkers[data.id];
    }
    delete allMarkers[data.id];
    renderMarkerList();
  });

  socket.on('tile_dl_start', function (data) {
    showDownloadProgress();
    $('dl-prog-text').textContent = '0 / ' + data.total.toLocaleString() + ' tiles';
  });

  socket.on('tile_dl_progress', function (data) {
    var pct = data.total > 0 ? Math.round(data.done / data.total * 100) : 0;
    $('dl-prog-fill').style.width = pct + '%';
    $('dl-prog-text').textContent =
      data.done.toLocaleString() + ' / ' + data.total.toLocaleString() +
      ' tiles  (' + data.skipped + ' cached)';
    $('dl-cancel-prog').style.display = 'inline-block';
  });

  socket.on('tile_dl_done', function (data) {
    $('dl-prog-fill').style.width = '100%';
    $('dl-prog-fill').style.background = data.cancelled ? 'var(--red)' : 'var(--green)';
    $('dl-cancel-prog').style.display = 'none';
    $('dl-prog-text').textContent = data.cancelled
      ? 'Cancelled — ' + data.done + ' tiles downloaded'
      : '✓ Done — ' + data.done + ' new tiles in ' + data.elapsed + 's';
    if (drawRect && map) { map.removeLayer(drawRect); drawRect = null; }
    if (map) map.eachLayer(function (l) { if (l.redraw) l.redraw(); });
    setTimeout(function () {
      var bar = $('dl-progress-bar');
      if (bar) bar.style.display = 'none';
    }, 8000);
  });

  socket.on('tile_dl_error', function (data) {
    alert('Download error: ' + data.message);
  });

}); // end window.load

/* =========================================================================
   PART 4 — PURE FUNCTIONS (no timing dependencies)
   ========================================================================= */

/* Safe emit — no-op if socket not yet connected */
function socketEmit(event, data) {
  if (socket) {
    socket.emit(event, data);
  } else {
    console.warn('socketEmit: socket not ready, dropped', event);
  }
}

/* ── Leaflet map ─────────────────────────────────────────────────── */
function initLeafletMap() {
  map = L.map('map', { center: [20, 0], zoom: 3, preferCanvas: true });

  L.tileLayer('/tiles/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© <a href="https://www.openstreetmap.org/">OpenStreetMap</a>',
  }).addTo(map);

  map.on('contextmenu', function (e) {
    if (drawMode) return;
    ctxLatLng = e.latlng;
    var menu = $('ctx-menu');
    menu.style.left = e.originalEvent.clientX + 'px';
    menu.style.top  = e.originalEvent.clientY + 'px';
    menu.style.display = 'block';
    L.DomEvent.stopPropagation(e);
  });

  map.on('click', function () {
    $('ctx-menu').style.display = 'none';
  });

  /* Rectangle draw for tile download */
  map.on('mousedown', function (e) {
    if (!drawMode || e.originalEvent.button !== 0) return;
    map.dragging.disable();
    drawStart = e.latlng;
    if (drawRect) { map.removeLayer(drawRect); drawRect = null; }
    L.DomEvent.stopPropagation(e);
  });

  map.on('mousemove', function (e) {
    if (!drawMode || !drawStart) return;
    var bounds = L.latLngBounds(drawStart, e.latlng);
    if (drawRect) { drawRect.setBounds(bounds); }
    else { drawRect = L.rectangle(bounds, { color: '#89b4fa', weight: 2, fillOpacity: 0.15 }).addTo(map); }
  });

  map.on('mouseup', function (e) {
    if (!drawMode || !drawStart) return;
    map.dragging.enable();
    var bounds = L.latLngBounds(drawStart, e.latlng);
    drawStart = null;
    exitDrawMode();
    if (!bounds.isValid() || bounds.getNorthEast().equals(bounds.getSouthWest())) return;
    openTileDownloadModal(bounds);
  });
}

/* ── Leaflet icons ───────────────────────────────────────────────── */
function nodeIcon(color, online) {
  return L.divIcon({
    html: '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30" viewBox="0 0 30 30">' +
      '<circle cx="15" cy="15" r="13" fill="' + color + '" stroke="#fff" stroke-width="2" opacity="' + (online ? 1 : 0.45) + '"/>' +
      '<path d="M10 15 Q15 7 20 15 Q15 23 10 15Z" fill="rgba(255,255,255,0.7)"/></svg>',
    className: '', iconSize: [30,30], iconAnchor: [15,15], popupAnchor: [0,-15],
  });
}

function pinIcon(color) {
  return L.divIcon({
    html: '<svg xmlns="http://www.w3.org/2000/svg" width="26" height="38" viewBox="0 0 26 38">' +
      '<path d="M13 0C5.8 0 0 5.8 0 13c0 10 13 25 13 25s13-15 13-25C26 5.8 20.2 0 13 0z"' +
      ' fill="' + color + '" stroke="#fff" stroke-width="1.5"/>' +
      '<circle cx="13" cy="13" r="5.5" fill="rgba(255,255,255,0.85)"/></svg>',
    className: '', iconSize: [26,38], iconAnchor: [13,38], popupAnchor: [0,-38],
  });
}

/* ── Node rendering ──────────────────────────────────────────────── */
function updateNodeMarker(node) {
  if (!map || !node.has_position) return;
  var color = node.id === myNodeId ? '#94e2d5' : (node.online ? '#89b4fa' : '#6c7086');
  var popup = '<b>' + esc(node.name) + '</b><br>ID: ' + esc(node.id) +
    '<br>SNR: ' + node.snr + ' dB' +
    (node.battery >= 0 ? '<br>Battery: ' + node.battery + '%' : '') +
    '<br>Hops: ' + node.hops +
    '<br>Last heard: ' + esc(node.last_heard);

  if (nodeMarkers[node.id]) {
    nodeMarkers[node.id].setLatLng([node.lat, node.lon]);
    nodeMarkers[node.id].setIcon(nodeIcon(color, node.online));
    nodeMarkers[node.id].setPopupContent(popup);
  } else {
    nodeMarkers[node.id] = L.marker([node.lat, node.lon], { icon: nodeIcon(color, node.online) })
      .bindPopup(popup, { className: 'mesh-popup' })
      .bindTooltip(node.name, { permanent: false, direction: 'top' })
      .addTo(map);
  }
}

function renderNodeList() {
  var list = $('node-list');
  if (!list) return;
  var entries = Object.entries(allNodes);
  if (!entries.length) {
    list.innerHTML = '<p class="empty-msg">Connect to a node to see the mesh</p>';
    return;
  }
  entries.sort(function (a, b) { return (b[1].online ? 1:-1) - (a[1].online ? 1:-1); });
  list.innerHTML = '';
  entries.forEach(function (kv) {
    var id = kv[0], node = kv[1];
    var isMe = id === myNodeId;
    var dotCls = isMe ? 'me' : (node.online ? 'online' : 'offline');
    var sub = [];
    if (node.has_position) sub.push('📍');
    sub.push('SNR ' + node.snr + 'dB');
    if (node.battery >= 0) sub.push('🔋' + node.battery + '%');
    if (!node.online) sub.push('• ' + node.last_heard);

    var el = document.createElement('div');
    el.className = 'list-item' + (node.online ? '' : ' offline');
    el.innerHTML =
      '<div class="node-dot ' + dotCls + '"></div>' +
      '<div class="item-info">' +
        '<div class="item-name">' + esc(node.name) +
          (isMe ? ' <em style="color:var(--teal);font-size:11px">(you)</em>' : '') +
        '</div>' +
        '<div class="item-sub">' + esc(sub.join('  ')) + '</div>' +
      '</div>' +
      (node.has_position
        ? '<button class="icon-btn" data-nid="' + esc(id) + '">📍</button>'
        : '');

    var panBtn = el.querySelector('.icon-btn');
    if (panBtn) {
      panBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        var nid = e.currentTarget.dataset.nid;
        if (map && nodeMarkers[nid]) {
          map.panTo(nodeMarkers[nid].getLatLng(), { animate: true });
          nodeMarkers[nid].openPopup();
        }
      });
    }
    list.appendChild(el);
  });
}

/* ── Custom marker rendering ─────────────────────────────────────── */
function markerPopupHtml(id, label) {
  return '<b>' + esc(label || 'Custom Marker') + '</b>' +
    '<div style="margin-top:6px;display:flex;gap:6px">' +
    '<button id="medit-' + id + '" style="background:#313244;color:#cdd6f4;' +
    'border:1px solid #45475a;border-radius:4px;padding:3px 10px;cursor:pointer;font-size:12px">Rename</button>' +
    '<button id="mdel-' + id + '" style="background:#f38ba8;color:#11111b;border:none;' +
    'border-radius:4px;padding:3px 10px;cursor:pointer;font-size:12px">Delete</button>' +
    '</div>';
}

function addCustomMarkerToMap(id, lat, lon, label, color) {
  if (!map) return;
  if (customMarkers[id]) map.removeLayer(customMarkers[id]);

  var m = L.marker([lat, lon], { icon: pinIcon(color), draggable: true })
    .bindPopup(markerPopupHtml(id, label), { className: 'mesh-popup' })
    .addTo(map);

  m.on('dragend', function (e) {
    var p = e.target.getLatLng();
    socketEmit('move_marker', { id: id, lat: p.lat, lon: p.lng });
  });

  m.on('popupopen', function () {
    var delBtn  = $('mdel-' + id);
    var editBtn = $('medit-' + id);
    if (delBtn)  delBtn.addEventListener('click',  function () {
      if (confirm('Delete this marker?')) socketEmit('delete_marker', { id: id });
    });
    if (editBtn) editBtn.addEventListener('click', function () {
      openEditMarkerModal(id);
    });
  });

  customMarkers[id] = m;
}

function renderMarkerList() {
  var list = $('marker-list');
  if (!list) return;
  var entries = Object.entries(allMarkers);
  if (!entries.length) {
    list.innerHTML = '<p class="empty-msg">Right-click the map to add a marker</p>';
    return;
  }
  list.innerHTML = '';
  entries.forEach(function (kv) {
    var id = kv[0], m = kv[1];
    var el = document.createElement('div');
    el.className = 'list-item';
    el.innerHTML =
      '<div style="width:12px;height:12px;border-radius:50%;background:' + esc(m.color) + ';flex-shrink:0"></div>' +
      '<div class="item-info">' +
        '<div class="item-name">' + esc(m.label || 'Marker') + '</div>' +
        '<div class="item-sub">' + parseFloat(m.lat).toFixed(5) + ', ' + parseFloat(m.lon).toFixed(5) + '</div>' +
      '</div>' +
      '<div class="item-actions">' +
        '<button class="icon-btn" data-mid="' + esc(id) + '" data-action="pan">📍</button>' +
        '<button class="icon-btn danger" data-mid="' + esc(id) + '" data-action="del">✕</button>' +
      '</div>';
    el.querySelectorAll('.icon-btn').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        var mid = btn.dataset.mid;
        if (btn.dataset.action === 'pan') {
          if (map && customMarkers[mid]) {
            map.panTo(customMarkers[mid].getLatLng(), { animate: true });
            customMarkers[mid].openPopup();
          }
        } else {
          if (confirm('Delete this marker?')) socketEmit('delete_marker', { id: mid });
        }
      });
    });
    list.appendChild(el);
  });
}

/* ── Chat / channels ─────────────────────────────────────────────── */
function activateTab(id) {
  document.querySelectorAll('.tab').forEach(function (t) {
    t.classList.toggle('active', t.dataset.tab === id);
  });
  document.querySelectorAll('.panel').forEach(function (p) {
    p.classList.toggle('active', p.dataset.panel === id);
  });
}

function ensureChannel(channel) {
  var key = String(channel);
  if (chatChannels[key]) return;

  var tab = document.createElement('div');
  tab.className = 'tab channel';
  tab.dataset.tab = 'ch-' + key;
  tab.textContent = key === '0' ? 'Primary' : 'CH ' + key;
  tab.addEventListener('click', function () { activateTab('ch-' + key); });
  $('tab-bar').appendChild(tab);

  var panel = document.createElement('div');
  panel.className = 'panel';
  panel.dataset.panel = 'ch-' + key;
  panel.innerHTML =
    '<div class="chat-log" id="log-' + key + '"></div>' +
    '<div class="chat-input-row">' +
    '<input type="text" id="input-' + key + '" placeholder="Type a message…"/>' +
    '<button class="send-btn" id="send-' + key + '">Send</button>' +
    '</div>';
  $('tab-content').appendChild(panel);

  $('send-' + key).addEventListener('click', function () { sendMsg(key); });
  $('input-' + key).addEventListener('keydown', function (e) {
    if (e.key === 'Enter') sendMsg(key);
  });

  chatChannels[key] = { tab: tab, panel: panel, log: $('log-' + key) };
  activateTab('ch-' + key);
}

function sendMsg(channel) {
  if (!isConnected) { alert('Not connected to a node.'); return; }
  var input = $('input-' + channel);
  if (!input) return;
  var text = input.value.trim();
  if (!text) return;
  input.value = '';
  socketEmit('send_message', { text: text, channel: parseInt(channel) });
}

function appendMessage(channel, fromName, text, ts, isOwn) {
  ensureChannel(channel);
  var log = chatChannels[String(channel)].log;
  var timeStr = new Date(ts * 1000).toLocaleTimeString();
  var div = document.createElement('div');
  div.className = 'msg' + (isOwn ? ' own' : '');
  div.innerHTML =
    '<div class="msg-header">' +
    '<span class="msg-name' + (isOwn ? ' own' : '') + '">' + esc(fromName) + '</span>' +
    '<span class="msg-time">' + timeStr + '</span>' +
    '</div><div class="msg-text">' + esc(text) + '</div>';
  log.appendChild(div);
  log.scrollTop = log.scrollHeight;
}

/* ── Draw mode ───────────────────────────────────────────────────── */
function enterDrawMode() {
  drawMode = true;
  $('map').style.cursor = 'crosshair';
  $('draw-hint').style.display = 'block';
  $('dl-btn').textContent = '✕ Cancel draw';
}

function exitDrawMode() {
  drawMode  = false;
  drawStart = null;
  $('map').style.cursor = '';
  $('draw-hint').style.display = 'none';
  $('dl-btn').textContent = '⬇ Download Tiles';
}

/* ── Tile download modal ─────────────────────────────────────────── */
function openTileDownloadModal(bounds) {
  downloadBounds = bounds;
  var n = bounds.getNorth().toFixed(5), s = bounds.getSouth().toFixed(5);
  var e = bounds.getEast().toFixed(5),  w = bounds.getWest().toFixed(5);
  $('dl-bounds-text').textContent = 'N ' + n + '  S ' + s + '  E ' + e + '  W ' + w;

  var sel = $('dl-zoom-preset');
  sel.innerHTML = '';
  ZOOM_PRESETS.forEach(function (p, i) {
    var opt = document.createElement('option');
    opt.value = i; opt.textContent = p.label;
    sel.appendChild(opt);
  });
  sel.selectedIndex = 2;  // Street (0-14) default

  updateDlZoomInputs();
  updateDlEstimate();
  showModal('tile-dl-modal');
}

function updateDlZoomInputs() {
  var idx    = parseInt($('dl-zoom-preset').value);
  var preset = ZOOM_PRESETS[idx];
  var custom = $('dl-custom-zoom-row');
  if (preset && preset.custom) {
    custom.style.display = 'flex';
  } else {
    custom.style.display = 'none';
    if (preset) { $('dl-z0').value = preset.z0; $('dl-z1').value = preset.z1; }
  }
}

function updateDlEstimate() {
  if (!downloadBounds) return;
  var z0 = parseInt($('dl-z0').value) || 0;
  var z1 = parseInt($('dl-z1').value) || 14;
  var count = estimateTiles(downloadBounds, Math.min(z0,z1), Math.max(z0,z1));
  var el = $('dl-estimate');
  el.textContent = '≈ ' + count.toLocaleString() + ' tiles';
  el.style.color = count > 50000 ? 'var(--red)' : count > 10000 ? 'var(--orange)' : 'var(--green)';
  $('dl-start-btn').disabled = count > 500000;
}

function latLonToTileXY(lat, lon, z) {
  var n   = Math.pow(2, z);
  var x   = Math.floor((lon + 180) / 360 * n);
  var r   = lat * Math.PI / 180;
  var y   = Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n);
  return { x: x, y: y };
}

function estimateTiles(bounds, z0, z1) {
  var n = bounds.getNorth(), s = bounds.getSouth();
  var e = bounds.getEast(),  w = bounds.getWest();
  var total = 0;
  for (var z = z0; z <= z1; z++) {
    var nw = latLonToTileXY(n, w, z);
    var se = latLonToTileXY(s, e, z);
    total += (Math.abs(se.x - nw.x) + 1) * (Math.abs(se.y - nw.y) + 1);
  }
  return total;
}

/* ── Download progress bar ───────────────────────────────────────── */
function showDownloadProgress() {
  var bar = $('dl-progress-bar');
  bar.style.display = 'flex';
  $('dl-prog-fill').style.width = '0%';
  $('dl-prog-fill').style.background = 'var(--blue)';
  $('dl-prog-text').textContent = 'Starting…';
  $('dl-cancel-prog').style.display = 'none';
}

/* ── Color swatches ──────────────────────────────────────────────── */
function renderSwatches(containerId, onChange, current) {
  var row = $(containerId);
  if (!row) return;
  row.innerHTML = '';
  COLORS.forEach(function (c) {
    var sw = document.createElement('div');
    sw.className = 'color-swatch' + (c.hex === current ? ' selected' : '');
    sw.style.background = c.hex;
    sw.title = c.name;
    sw.addEventListener('click', function () {
      row.querySelectorAll('.color-swatch').forEach(function (s) { s.classList.remove('selected'); });
      sw.classList.add('selected');
      onChange(c.hex);
    });
    row.appendChild(sw);
  });
}
