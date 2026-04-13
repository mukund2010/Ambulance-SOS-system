/* ════════════════════════════════════════════════════════════
   Ambulance SOS System — MAIN APP
   ════════════════════════════════════════════════════════════ */
'use strict';

// ─── State ────────────────────────────────────────────────────
const state = {
  token: null,
  user: null,
  role: 'driver',
  socket: null,
  activeSosEvent: null,
  driverLat: null,
  driverLng: null,
  gpsWatchId: null,
  gpsSimulating: false,
  simInterval: null,
  maps: {},         // { driver, traffic, hospital, vehicle }
  markers: {},
  routes: {},
  radiusCircles: {},  // { driver, traffic, hospital, vehicle } -> L.circle
  alertRadius: 500,  // meters
  radiusUpdateCount: 0,
  vehiclesInRadiusCount: 0,
  alertCount: 0,
  driverStats: { total: 0, resolved: 0 },
  trafficStats: { alertsToday: 0 },
  vehicleAlertHistory: [],
  vehicleLat: null,
  vehicleLng: null,
};

// ─── API Helpers ──────────────────────────────────────────────
const API = {
  async post(path, body) {
    const headers = { 'Content-Type': 'application/json' };
    if (state.token) headers['Authorization'] = `Bearer ${state.token}`;
    const res = await fetch(path, { method: 'POST', headers, body: JSON.stringify(body) });
    return res.json();
  },
  async get(path) {
    const headers = {};
    if (state.token) headers['Authorization'] = `Bearer ${state.token}`;
    const res = await fetch(path, { headers });
    return res.json();
  }
};

// ─── Toast Notifications ──────────────────────────────────────
function showToast(title, msg, type = 'info', duration = 5000) {
  const icons = { danger: '🚨', success: '✅', warning: '⚠️', info: 'ℹ️' };
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.innerHTML = `
    <span class="toast-icon">${icons[type] || 'ℹ️'}</span>
    <div class="toast-body">
      <div class="toast-title">${title}</div>
      <div class="toast-msg">${msg}</div>
    </div>
  `;
  container.appendChild(toast);
  setTimeout(() => {
    toast.classList.add('fade-out');
    setTimeout(() => toast.remove(), 300);
  }, duration);
}

// ─── Page Switcher ─────────────────────────────────────────────
function showPage(pageId) {
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  const pg = document.getElementById(pageId);
  if (pg) pg.classList.add('active');
}

// ═════════════════════════════════════════════════════════════
//  LOGIN
// ═════════════════════════════════════════════════════════════
const demoCreds = {
  driver: { username: 'driver1', password: 'driver123' },
  traffic: { username: 'traffic1', password: 'traffic123' },
  hospital: { username: 'hospital1', password: 'hospital123' },
  patient: { username: 'patient1', password: 'patient123' }
};

const credHints = {
  driver: 'driver1 / driver123',
  traffic: 'traffic1 / traffic123',
  hospital: 'hospital1 / hospital123',
  patient: 'patient1 / patient123'
};

// Role selection
document.querySelectorAll('.role-card').forEach(card => {
  card.addEventListener('click', () => {
    document.querySelectorAll('.role-card').forEach(c => c.classList.remove('active'));
    card.classList.add('active');
    state.role = card.dataset.role;
    document.getElementById('demo-creds').textContent = credHints[state.role];
    
    // Update labels for patient phone/OTP login alternative
    if (state.role === 'patient') {
      document.querySelector('label[for="username"]').textContent = 'Phone Number (or Username)';
      document.querySelector('label[for="password"]').textContent = 'OTP (or Password)';
      document.getElementById('username').placeholder = 'Enter phone or username';
      document.getElementById('password').placeholder = 'Enter OTP or password';
    } else {
      document.querySelector('label[for="username"]').textContent = 'Username';
      document.querySelector('label[for="password"]').textContent = 'Password';
      document.getElementById('username').placeholder = 'Enter your username';
      document.getElementById('password').placeholder = 'Enter your password';
    }
  });
});

// Toggle password
document.getElementById('toggle-pw').addEventListener('click', () => {
  const pw = document.getElementById('password');
  pw.type = pw.type === 'password' ? 'text' : 'password';
});

// Auto-fill demo
document.getElementById('demo-fill-btn').addEventListener('click', () => {
  const creds = demoCreds[state.role];
  document.getElementById('username').value = creds.username;
  document.getElementById('password').value = creds.password;
});

// Login form submit
document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('login-btn');
  const errEl = document.getElementById('login-error');
  const username = document.getElementById('username').value.trim();
  const password = document.getElementById('password').value.trim();

  btn.innerHTML = '<span class="btn-text">Authenticating...</span>';
  btn.disabled = true;
  errEl.classList.add('hidden');

  try {
    const result = await API.post('/api/login', { username, password });
    if (result.error) {
      errEl.textContent = result.error;
      errEl.classList.remove('hidden');
      btn.innerHTML = '<span class="btn-text">Sign In & Enter System</span><span class="btn-icon">→</span>';
      btn.disabled = false;
      return;
    }
    state.token = result.token;
    state.user = result.user;

    // Connect socket
    connectSocket();

    // Route to dashboard
    switch (state.user.role) {
      case 'driver': initDriverDashboard(); break;
      case 'traffic': initTrafficDashboard(); break;
      case 'hospital': initHospitalDashboard(); break;
      case 'vehicle': initVehicleDashboard(); break;
      case 'patient': initPatientDashboard(); break;  // NEW
    }
  } catch (err) {
    errEl.textContent = 'Connection error. Please try again.';
    errEl.classList.remove('hidden');
    btn.innerHTML = '<span class="btn-text">Sign In & Enter System</span><span class="btn-icon">→</span>';
    btn.disabled = false;
  }
});

// ─── Socket Connection ────────────────────────────────────────
function connectSocket() {
  state.socket = io();

  state.socket.on('connect', () => {
    console.log('[Socket] Connected, registering userId:', state.user.id, 'role:', state.user.role);
    state.socket.emit('register', { userId: state.user.id, role: state.user.role, hospitalId: state.user.hospitalId || null });
  });

  state.socket.on('location:update', handleLocationUpdate);
  state.socket.on('sos:triggered', handleSosTriggered);
  state.socket.on('sos:resolved', handleSosResolved);
  state.socket.on('sos:current', handleCurrentSos);
  state.socket.on('ambulances:positions', handleAmbulancesPositions);
  state.socket.on('alert:vehicle', handleVehicleAlert);
  state.socket.on('alert:hospital', handleHospitalAlert);
  state.socket.on('alert:traffic', handleTrafficAlert);

  // ── Hospital real-time events (only processed on hospital dashboard)
  state.socket.on('hospital:sos_incoming', handleHospitalSOSIncoming);
  state.socket.on('hospital:sos_accepted', handleHospitalSOSAccepted);
  state.socket.on('hospital:driver_location', handleHospitalDriverLocation);
  state.socket.on('hospital:sos_completed', handleHospitalSOSCompleted);

  // ── Traffic real-time events
  state.socket.on('traffic:sos_active', handleTrafficSOSActive);
  state.socket.on('traffic:driver_location', handleTrafficDriverLocation);
  state.socket.on('traffic:sos_completed', handleTrafficSOSCompleted);
  state.socket.on('junction:update', (data) => { updateJunctionMarker(data.junctionId, data.state); });
  state.socket.on('junction:clear_all', () => { trafficJunctions.forEach(j => { j.state = 'green'; updateJunctionMarker(j.id, 'green'); }); });

  // ── Radius events
  state.socket.on('radius:update', handleRadiusUpdate);
  state.socket.on('radius:enter', handleRadiusEnter);
  state.socket.on('radius:exit', handleRadiusExit);

  // ── Patient SOS events (driver side)
  state.socket.on('sos:incoming', handleDriverSOSIncoming);
  state.socket.on('patient:location', handlePatientLocationUpdate);

  // ── Patient SOS events (patient side)
  state.socket.on('sos:accepted', handlePatientSOSAccepted);
  state.socket.on('sos:request_updated', handleSOSRequestUpdated);
  state.socket.on('sos:reassigned', handleSOSReassigned);
  state.socket.on('sos:no_drivers', handleSOSNoDrivers);
  state.socket.on('sos:eta_update', handlePatientETAUpdate);
}

// ═════════════════════════════════════════════════════════════
//  DRIVER DASHBOARD
// ═════════════════════════════════════════════════════════════
function initDriverDashboard() {
  showPage('driver-dashboard');

  // Set user info
  document.getElementById('driver-user-info').textContent = `👤 ${state.user.name}`;
  document.getElementById('driver-vehicle-id').textContent = state.user.vehicleId || 'AMB-001';
  document.getElementById('driver-name-display').textContent = state.user.name;

  // Logout
  document.getElementById('driver-logout').addEventListener('click', logout);

  // Init map
  setTimeout(() => {
    initDriverMap();
    startGps();
  }, 300);

  // Center map
  document.getElementById('driver-center-map').addEventListener('click', () => {
    if (state.driverLat && state.maps.driver) {
      state.maps.driver.setView([state.driverLat, state.driverLng], 15);
    }
  });

  // Simulate movement
  document.getElementById('driver-simulate-btn').addEventListener('click', toggleSimulation);

  // ── Radius slider
  const slider = document.getElementById('driver-radius-slider');
  slider.addEventListener('input', () => {
    const r = parseInt(slider.value);
    state.alertRadius = r;
    document.getElementById('driver-radius-display').textContent =
      r >= 1000 ? `${(r / 1000).toFixed(1)} km` : `${r} m`;
    // Update circle visually in real time
    if (state.radiusCircles.driver) state.radiusCircles.driver.setRadius(r);
  });
  slider.addEventListener('change', () => {
    // Commit to server when user stops dragging
    if (state.activeSosEvent) {
      API.post('/api/sos/radius', { vehicleId: state.user.vehicleId || 'AMB-001', radius: state.alertRadius });
    }
  });

  // Load stats
  loadDriverStats();

  // Check for existing SOS
  checkExistingSos();

  // Check for pending PATIENT SOS requests assigned to this driver
  // Runs 1.5s after init to catch requests sent before driver logged in
  setTimeout(checkPendingPatientSOS, 1500);
}

// ─── Poll backend for pending patient SOS on driver login ──────────────────
async function checkPendingPatientSOS() {
  if (state.user.role !== 'driver') return;
  try {
    const pending = await API.get('/api/sos-request/my-pending');
    console.log('[Driver] Pending patient SOS:', pending.length);
    if (Array.isArray(pending) && pending.length > 0) {
      const request = pending[0];
      if (!driverActiveSosRequestId) {
        driverActiveSosRequestId = request.id;
        showDriverIncomingSOSCard(request);
        showToast('Pending SOS!', 'Patient ' + request.patientName + ' is waiting for help', 'danger', 15000);
      }
    }
  } catch (e) {
    console.warn('[Driver] checkPendingPatientSOS error:', e);
  }
}

function initDriverMap() {
  const map = L.map('driver-map', {
    center: [28.6139, 77.2090],  // Connaught Place, Delhi
    zoom: 13,
    zoomControl: false
  });

  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© OpenStreetMap'
  }).addTo(map);

  L.control.zoom({ position: 'bottomright' }).addTo(map);

  state.maps.driver = map;

  // Add hospital markers
  loadHospitals().then(hospitals => {
    hospitals.forEach(h => {
      const icon = L.divIcon({
        html: `<div style="background:#10b981;color:white;padding:4px 8px;border-radius:6px;font-size:11px;font-weight:700;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,0.5)">🏥 ${h.name.split(' ')[0]}</div>`,
        className: '', iconAnchor: [0, 0]
      });
      L.marker([h.lat, h.lng], { icon }).addTo(map)
        .bindPopup(`<b>🏥 ${h.name}</b><br>${h.address}<br>Emergency: ${h.emergency ? '✅' : '❌'}`);
    });
    state.hospitals = hospitals;
  });
}

function startGps() {
  if (!navigator.geolocation) {
    document.getElementById('driver-gps-signal').textContent = '🔴 GPS Not Available';
    showToast('GPS Required', 'Your browser does not support GPS. Please use a device with location services.', 'danger', 15000);
    return;
  }

  document.getElementById('driver-gps-signal').textContent = '🟡 Searching...';
  updateDriverGpsStatusLine('🟡 Searching for GPS...');

  function onGpsAcquired(pos, label) {
    updateDriverLocation(pos.coords.latitude, pos.coords.longitude);
    document.getElementById('driver-gps-signal').textContent = '🟢 ' + label;
    updateDriverGpsStatusLine('🟢 GPS active — ready to receive patient SOS');

    state.gpsWatchId = navigator.geolocation.watchPosition(
      p => updateDriverLocation(p.coords.latitude, p.coords.longitude),
      () => {},
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
    );
  }

  function onAllGpsFailed(err) {
    document.getElementById('driver-gps-signal').textContent = '🔴 GPS Failed — Enable Location';
    updateDriverGpsStatusLine('🔴 GPS failed — enable location and refresh');
    showToast('GPS Required', 'Could not get your location: ' + err.message + '. Please enable location access in browser settings and refresh.', 'danger', 20000);
    // Keep retrying every 10s in case user enables location
    setTimeout(() => startGps(), 10000);
  }

  navigator.geolocation.getCurrentPosition(
    (pos) => onGpsAcquired(pos, 'GPS Active'),
    () => {
      document.getElementById('driver-gps-signal').textContent = '🟡 Trying network location...';
      navigator.geolocation.getCurrentPosition(
        (pos) => onGpsAcquired(pos, 'GPS Active (Network)'),
        (err) => onAllGpsFailed(err),
        { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 }
      );
    },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
  );
}

function updateDriverLocation(lat, lng) {
  // calculate heading if moved
  if (state.driverLat && state.driverLng && (state.driverLat !== lat || state.driverLng !== lng)) {
    const lat1 = state.driverLat * Math.PI / 180;
    const lng1 = state.driverLng * Math.PI / 180;
    const lat2 = lat * Math.PI / 180;
    const lng2 = lng * Math.PI / 180;
    const dLng = lng2 - lng1;
    const y = Math.sin(dLng) * Math.cos(lat2);
    const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
    const brng = Math.atan2(y, x);
    state.driverHeading = (brng * 180 / Math.PI + 360) % 360;
  } else if (state.driverHeading === undefined) {
    state.driverHeading = 0;
  }

  state.driverLat = lat;
  state.driverLng = lng;

  document.getElementById('driver-lat').textContent = lat.toFixed(5);
  document.getElementById('driver-lng').textContent = lng.toFixed(5);

  // Update or create ambulance marker
  if (!state.markers.driverAmbulance) {
    const icon = L.divIcon({
      html: `<div class="amb-marker-driver">🚑</div>`,
      className: '',
      iconSize: [40, 40],
      iconAnchor: [20, 20]
    });
    state.markers.driverAmbulance = L.marker([lat, lng], { icon }).addTo(state.maps.driver);
    state.maps.driver.setView([lat, lng], 15);
    enableSosButton();
  } else {
    state.markers.driverAmbulance.setLatLng([lat, lng]);
  }

  if (state.activeSosEvent && state.maps.driver) {
    createOrUpdateRadiusCircle("driver", lat, lng, state.alertRadius, state.driverHeading || 0);
  }

  // Keep server + other dashboards aligned with real driver position in standby,
  // not only during driver-initiated hospital SOS (previously location never synced).
  syncDriverLocationToServer(!!state.activeSosEvent);

  if (patientNavPendingDriverGps && patientNavTarget && state.driverLat != null && state.driverLng != null) {
    patientNavPendingDriverGps = false;
    if (driverMissionPhase === 'drop' && patientNavTarget.hospital) {
      const h = patientNavTarget.hospital;
      drawHospitalNavRoute(state.driverLat, state.driverLng, h.lat, h.lng, h.name);
    } else {
      drawPatientNavRoute(state.driverLat, state.driverLng, patientNavTarget.lat, patientNavTarget.lng);
    }
  }
}

function updateDriverGpsStatusLine(text) {
  const el = document.getElementById('driver-gps-status-line');
  if (el) el.textContent = text;
}

function enableSosButton() {
  // No-op: driver SOS button removed — driver only receives patient SOS requests
}

async function handleSosTrigger() {
  // Driver SOS disabled — workflow is patient-initiated only
  return;

  if (state.activeSosEvent) return;

  const vehicleId = state.user.vehicleId || 'AMB-001';

  const btn = document.getElementById('sos-btn');
  if (btn) btn.disabled = true;

  try {
    const result = await API.post('/api/sos/trigger', {
      lat: state.driverLat,
      lng: state.driverLng,
      vehicleId
    });

    if (result.error) {
      showToast('Error', result.error, 'danger');
      btn.disabled = false;
      return;
    }

    state.activeSosEvent = result.sosEvent;
    state.driverStats.total++;
    document.getElementById('driver-total-sos').textContent = state.driverStats.total;

    activateSosUI(result.sosEvent, result.nearestHospital);

    // Draw route on map
    drawRoute(result.sosEvent.lat, result.sosEvent.lng, result.nearestHospital.lat, result.nearestHospital.lng, 'driver');

    showToast('🚨 SOS ACTIVATED', `Routing to ${result.nearestHospital.name}. ETA: ${result.etaMinutes} min`, 'danger', 10000);

    // Start sending location updates
    sendLocationUpdate();

  } catch (err) {
    showToast('Error', 'Failed to trigger SOS', 'danger');
    btn.disabled = false;
  }
}

function activateSosUI(sosEvent, hospital) {
  const btn = document.getElementById('sos-btn');
  btn.classList.add('active-sos');

  const container = document.getElementById('sos-ring-container');
  container.classList.add('pulsing');

  document.getElementById('sos-label').textContent = 'ACTIVE';
  document.getElementById('sos-sublabel').textContent = 'EMERGENCY IN PROGRESS';
  document.getElementById('sos-hint').textContent = '🚨 SOS ACTIVATED — Emergency response triggered!';

  // Status pill
  document.querySelector('#driver-status-pill .status-dot').className = 'status-dot sos';
  document.getElementById('driver-status-text').textContent = 'SOS ACTIVE';

  // Show SOS info card
  const infoCard = document.getElementById('driver-sos-info');
  infoCard.classList.remove('hidden');
  document.getElementById('driver-hospital-name').textContent = sosEvent.targetHospitalName;
  document.getElementById('driver-distance').textContent = `${sosEvent.distanceKm} km`;
  document.getElementById('driver-eta').textContent = `${sosEvent.etaMinutes} min`;

  // Show radius control card
  document.getElementById('driver-radius-card').classList.remove('hidden');
  state.alertRadius = sosEvent.alertRadius || state.alertRadius;
  const slider = document.getElementById('driver-radius-slider');
  slider.value = state.alertRadius;
  const r = state.alertRadius;
  document.getElementById('driver-radius-display').textContent =
    r >= 1000 ? `${(r / 1000).toFixed(1)} km` : `${r} m`;

  // Draw initial radius circle on driver map
  if (state.driverLat && state.maps.driver) {
    createOrUpdateRadiusCircle('driver', state.driverLat, state.driverLng, state.alertRadius);
  }
}

async function resolveSos() {
  if (!state.activeSosEvent) return;

  try {
    const result = await API.post(`/api/sos/resolve/${state.activeSosEvent.id}`, {});
    if (result.success) {
      state.driverStats.resolved++;
      document.getElementById('driver-resolved-sos').textContent = state.driverStats.resolved;

      state.activeSosEvent = null;

      // Reset SOS UI
      const btn = document.getElementById('sos-btn');
      btn.classList.remove('active-sos');
      btn.disabled = false;
      document.getElementById('sos-ring-container').classList.remove('pulsing');
      document.getElementById('sos-label').textContent = 'SOS';
      document.getElementById('sos-sublabel').textContent = 'PRESS TO ACTIVATE';
      document.getElementById('driver-status-pill .status-dot') &&
        (document.querySelector('#driver-status-pill .status-dot').className = 'status-dot idle');
      document.getElementById('driver-status-text').textContent = 'STANDBY';
      document.getElementById('driver-sos-info').classList.add('hidden');
      document.getElementById('driver-radius-card').classList.add('hidden');

      // Remove route
      if (state.routes.driver) {
        state.maps.driver.removeLayer(state.routes.driver);
        state.routes.driver = null;
      }
      // Remove radius circle
      removeRadiusCircle('driver');

      showToast('SOS Resolved', 'Emergency has been resolved. Returning to standby.', 'success');
    }
  } catch (err) {
    showToast('Error', 'Failed to resolve SOS', 'danger');
  }
}

let lastDriverLocationSyncMs = 0;
const DRIVER_LOCATION_STANDBY_MS = 4000;

/** Push driver GPS to server so patient dispatch uses real coords, not stale DB seed. */
async function syncDriverLocationToServer(rapid) {
  if (state.user?.role !== 'driver') return;
  if (state.driverLat == null || state.driverLng == null) return;
  if (!Number.isFinite(state.driverLat) || !Number.isFinite(state.driverLng)) return;

  const now = Date.now();
  if (!rapid) {
    if (now - lastDriverLocationSyncMs < DRIVER_LOCATION_STANDBY_MS) return;
  }
  lastDriverLocationSyncMs = now;

  try {
    const result = await API.post('/api/location/update', {
      lat: state.driverLat,
      lng: state.driverLng,
      heading: state.driverHeading,
      vehicleId: state.user.vehicleId || 'AMB-001'
    });

    if (result.etaUpdate && state.activeSosEvent) {
      const distEl = document.getElementById('driver-distance');
      const etaEl = document.getElementById('driver-eta');
      if (distEl) distEl.textContent = `${result.etaUpdate.distanceKm} km`;
      if (etaEl) etaEl.textContent = `${result.etaUpdate.etaMinutes} min`;
    }
  } catch (e) { /* offline */ }
}

async function sendLocationUpdate() {
  await syncDriverLocationToServer(true);
}

function toggleSimulation() {
  if (!state.driverLat || !state.driverLng) {
    showToast('GPS Required', 'Enable GPS first — simulation moves you from your real position.', 'warning');
    return;
  }
  if (state.gpsSimulating) {
    clearInterval(state.simInterval);
    state.gpsSimulating = false;
    document.getElementById('driver-simulate-btn').textContent = '▶ Simulate Movement';
  } else {
    state.gpsSimulating = true;
    document.getElementById('driver-simulate-btn').textContent = '⏹ Stop Simulation';
    state.simInterval = setInterval(() => {
      state.driverLat += (Math.random() - 0.5) * 0.0008;
      state.driverLng += (Math.random() - 0.5) * 0.0008;
      updateDriverLocation(state.driverLat, state.driverLng);
    }, 2000);
  }
}

async function checkExistingSos() {
  try {
    const events = await API.get('/api/sos-events/active');
    const myEvent = events.find(e => e.driverId === state.user.id);
    if (myEvent) {
      state.activeSosEvent = myEvent;
      const hosp = { lat: myEvent.targetHospitalLat, lng: myEvent.targetHospitalLng, name: myEvent.targetHospitalName };
      activateSosUI(myEvent, hosp);
      if (state.driverLat) drawRoute(state.driverLat, state.driverLng, hosp.lat, hosp.lng, 'driver');
    }
  } catch (e) { }
}

async function loadDriverStats() {
  try {
    const events = await API.get('/api/sos-events');
    const myEvents = events.filter(e => e.driverId === state.user.id);
    state.driverStats.total = myEvents.length;
    state.driverStats.resolved = myEvents.filter(e => e.status === 'resolved').length;
    document.getElementById('driver-total-sos').textContent = state.driverStats.total;
    document.getElementById('driver-resolved-sos').textContent = state.driverStats.resolved;
  } catch (e) { }
}


// ═════════════════════════════════════════════════════════════
//  TRAFFIC DASHBOARD
// ═════════════════════════════════════════════════════════════
// ─── Traffic state ────────────────────────────────────────────
let trafficJunctions = [];             // junction objects from server
let trafficJunctionMarkers = {};       // junctionId -> L.marker
let trafficAmbulanceMarker = null;     // active ambulance marker
let trafficPatientMarker = null;       // patient marker
let trafficHospitalMarker = null;      // hospital destination marker
let trafficRoute = null;               // L.polyline for active route
let trafficActiveSOS = null;           // active sosRequest

function initTrafficDashboard() {
  showPage('traffic-dashboard');

  document.getElementById('traffic-user-info').textContent = '👤 ' + state.user.name;
  document.getElementById('traffic-officer-name').textContent = state.user.name;
  document.getElementById('traffic-zone').textContent = state.user.zone || 'Zone A - Central';
  document.getElementById('traffic-logout').addEventListener('click', logout);

  document.getElementById('traffic-center-map').addEventListener('click', () => {
    if (state.maps.traffic) state.maps.traffic.setView([28.6139, 77.2090], 11);
  });

  const clearAllBtn = document.getElementById('traffic-clear-all-btn');
  if (clearAllBtn) {
    clearAllBtn.onclick = clearAllSignals;
  }

  setTimeout(() => {
    initTrafficMap();
    loadActiveEmergencies();
    loadAmbulancePositions();
    loadJunctions();
  }, 300);
}

function initTrafficMap() {
  const map = L.map('traffic-map', {
    center: [28.6139, 77.2090],
    zoom: 11,
    zoomControl: false
  });

  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19
  }).addTo(map);

  L.control.zoom({ position: 'bottomright' }).addTo(map);

  state.maps.traffic = map;
  state.markers.trafficAmbs = {};

  loadHospitals().then(hospitals => {
    state.hospitals = hospitals;
    hospitals.forEach(h => addHospitalMarker(h, 'traffic'));
  });
}

async function loadJunctions() {
  try {
    const junctions = await API.get('/api/junctions');
    trafficJunctions = junctions;
    renderJunctionGrid(junctions);
    placeJunctionMarkers(junctions);
    document.getElementById('traffic-junc-count').textContent = junctions.length;
  } catch (e) { console.warn('Failed to load junctions', e); }
}

function renderJunctionGrid(junctions) {
  const grid = document.getElementById('signal-grid');
  if (!grid) return;

  grid.innerHTML = junctions.map(j => {
    const isGreen = j.state === 'green';
    return '<div class="signal-item" id="junc-item-' + j.id + '" style="display:flex;align-items:center;justify-content:space-between;padding:8px 12px;border-bottom:1px solid rgba(255,255,255,0.06);">' +
      '<div style="display:flex;align-items:center;gap:10px;">' +
        '<span id="junc-dot-' + j.id + '" style="width:14px;height:14px;border-radius:50%;background:' + (isGreen ? '#16a34a' : '#dc2626') + ';box-shadow:0 0 8px ' + (isGreen ? 'rgba(22,163,106,0.6)' : 'rgba(220,38,38,0.6)') + ';display:inline-block;"></span>' +
        '<span style="font-size:13px;color:#e5e7eb;font-weight:600;">' + j.name + '</span>' +
      '</div>' +
      '<button class="signal-btn" id="junc-btn-' + j.id + '" data-jid="' + j.id + '" style="padding:5px 12px;border-radius:8px;border:none;font-size:12px;font-weight:700;cursor:pointer;' +
        (isGreen
          ? 'background:#16a34a;color:white;'
          : 'background:linear-gradient(135deg,#16a34a,#059669);color:white;') + '">' +
        (isGreen ? '✅ Green' : '🟢 Clear') +
      '</button>' +
    '</div>';
  }).join('');

  // Attach click listeners
  junctions.forEach(j => {
    const btn = document.getElementById('junc-btn-' + j.id);
    if (btn) {
      btn.addEventListener('click', () => overrideJunction(j.id));
    }
  });
}

function placeJunctionMarkers(junctions) {
  if (!state.maps.traffic) return;
  // Remove old markers
  Object.values(trafficJunctionMarkers).forEach(m => m.remove());
  trafficJunctionMarkers = {};

  junctions.forEach(j => {
    const color = j.state === 'green' ? '#16a34a' : '#dc2626';
    const icon = L.divIcon({
      html: '<div style="background:' + color + ';width:16px;height:16px;border-radius:50%;border:3px solid white;box-shadow:0 0 8px ' + color + ';" title="' + j.name + '"></div>',
      className: '', iconAnchor: [11, 11], iconSize: [22, 22]
    });
    trafficJunctionMarkers[j.id] = L.marker([j.lat, j.lng], { icon })
      .addTo(state.maps.traffic)
      .bindPopup('<b>🚦 ' + j.name + '</b><br>Signal: <span style="color:' + color + ';font-weight:800;">' + j.state.toUpperCase() + '</span>');
  });
}

function updateJunctionMarker(junctionId, newState) {
  const j = trafficJunctions.find(x => x.id === junctionId);
  if (!j) return;
  j.state = newState;

  // Update the dot in the grid
  const dot = document.getElementById('junc-dot-' + junctionId);
  if (dot) {
    const color = newState === 'green' ? '#16a34a' : '#dc2626';
    dot.style.background = color;
    dot.style.boxShadow = '0 0 8px ' + (newState === 'green' ? 'rgba(22,163,106,0.6)' : 'rgba(220,38,38,0.6)');
  }
  const btn = document.getElementById('junc-btn-' + junctionId);
  if (btn) {
    if (newState === 'green') {
      btn.textContent = '✅ Green';
      btn.style.background = '#16a34a';
    } else {
      btn.textContent = '🟢 Clear';
      btn.style.background = 'linear-gradient(135deg,#16a34a,#059669)';
    }
  }

  // Update map marker
  if (trafficJunctionMarkers[junctionId] && state.maps.traffic) {
    trafficJunctionMarkers[junctionId].remove();
    const color = newState === 'green' ? '#16a34a' : '#dc2626';
    const icon = L.divIcon({
      html: '<div style="background:' + color + ';width:16px;height:16px;border-radius:50%;border:3px solid white;box-shadow:0 0 8px ' + color + ';" title="' + j.name + '"></div>',
      className: '', iconAnchor: [11, 11], iconSize: [22, 22]
    });
    trafficJunctionMarkers[junctionId] = L.marker([j.lat, j.lng], { icon })
      .addTo(state.maps.traffic)
      .bindPopup('<b>🚦 ' + j.name + '</b><br>Signal: <span style="color:' + color + ';font-weight:800;">' + newState.toUpperCase() + '</span>');
  }
}

async function overrideJunction(junctionId) {
  try {
    const result = await API.post('/api/junctions/' + junctionId + '/override', { state: 'green' });
    if (result.error) { showToast('Error', result.error, 'danger'); return; }
    updateJunctionMarker(junctionId, 'green');
    const j = trafficJunctions.find(x => x.id === junctionId);
    showToast('🟢 Signal Cleared', (j ? j.name : junctionId) + ' is now GREEN', 'success', 3000);
  } catch (e) {
    showToast('Error', 'Failed to override junction', 'danger');
  }
}

async function clearAllSignals() {
  try {
    await API.post('/api/junctions/clear-all', {});
    trafficJunctions.forEach(j => { j.state = 'green'; updateJunctionMarker(j.id, 'green'); });
    showToast('🟢 All Cleared!', 'All junctions are now GREEN — Emergency corridor active!', 'success', 5000);
  } catch (e) {
    showToast('Error', 'Failed to clear all signals', 'danger');
  }
}

async function loadActiveEmergencies() {
  try {
    const events = await API.get('/api/sos-events/active');
    updateTrafficEmergencyPanel(events);

    if (events.length > 0) {
      document.getElementById('ticker-text').textContent =
        '🚨 ' + events.length + ' ACTIVE EMERGENC' + (events.length > 1 ? 'IES' : 'Y') + ' — CLEAR ROUTES NOW';
    }
  } catch (e) { }
}

async function loadAmbulancePositions() {
  try {
    const ambulances = await API.get('/api/ambulances');
    ambulances.forEach(amb => updateTrafficAmbulanceMarker(amb));
    document.getElementById('traffic-active-amb').textContent = ambulances.length;
  } catch (e) { }
}

function updateTrafficEmergencyPanel(events) {
  const list = document.getElementById('traffic-emergency-list');
  const countBadge = document.getElementById('traffic-sos-count');

  countBadge.textContent = events.length;

  if (events.length === 0) {
    list.innerHTML = '<div class="empty-state"><span>✅</span><p>No active emergencies</p></div>';
    return;
  }

  list.innerHTML = events.map(e =>
    '<div class="emergency-item">' +
      '<span class="ei-icon">🚑</span>' +
      '<div class="ei-info">' +
        '<span class="ei-title">' + e.vehicleId + '</span>' +
        '<span class="ei-sub">→ ' + e.targetHospitalName + '</span>' +
        '<span class="ei-eta">ETA: ' + e.etaMinutes + ' min | ' + e.distanceKm + ' km</span>' +
      '</div>' +
    '</div>'
  ).join('');
}

function updateTrafficAmbulanceMarker(amb) {
  if (!state.maps.traffic) return;
  const isSos = amb.status === 'sos' || amb.status === 'busy';
  const icon = L.divIcon({
    html: '<div style="background:' + (isSos ? '#ff3d3d' : '#f59e0b') + ';color:white;padding:4px 8px;border-radius:6px;font-size:11px;font-weight:700;box-shadow:0 2px 8px rgba(0,0,0,0.5);' + (isSos ? 'animation:blink 0.8s infinite;' : '') + '">🚑 ' + amb.id + '</div>',
    className: '', iconAnchor: [0, 0]
  });

  if (state.markers.trafficAmbs[amb.id]) {
    state.markers.trafficAmbs[amb.id].setLatLng([amb.lat, amb.lng]);
  } else {
    state.markers.trafficAmbs[amb.id] = L.marker([amb.lat, amb.lng], { icon })
      .addTo(state.maps.traffic)
      .bindPopup('<b>🚑 ' + amb.id + '</b><br>Driver: ' + amb.driverName + '<br>Status: ' + amb.status.toUpperCase());
  }
}

function handleTrafficAlert(data) {
  state.trafficStats.alertsToday++;
  document.getElementById('traffic-alerts-today').textContent = state.trafficStats.alertsToday;
  document.getElementById('ticker-text').textContent = data.message;

  if (data.lat && data.targetHospital) {
    drawRoute(data.lat, data.lng, data.targetHospital.lat, data.targetHospital.lng, 'traffic');
    if (state.maps.traffic) state.maps.traffic.setView([data.lat, data.lng], 14);
  }

  showToast('🚨 Emergency Alert', data.message, 'danger', 8000);
  loadActiveEmergencies();
}

// ─── Traffic: handle new SOS with route ───────────────────────
function handleTrafficSOSActive(data) {
  if (state.user.role !== 'traffic') return;
  const { sosRequest, driverLat, driverLng } = data;
  trafficActiveSOS = sosRequest;

  state.trafficStats.alertsToday++;
  document.getElementById('traffic-alerts-today').textContent = state.trafficStats.alertsToday;
  document.getElementById('ticker-text').textContent =
    '🚨 EMERGENCY — ' + sosRequest.assignedAmbulanceId + ' → ' + sosRequest.targetHospitalName + ' — CLEAR ROUTE!';

  // Show route card
  const routeCard = document.getElementById('traffic-route-card');
  if (routeCard) routeCard.classList.remove('hidden');
  const el = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
  el('traffic-route-amb', sosRequest.assignedAmbulanceId + ' (' + sosRequest.assignedDriverName + ')');
  el('traffic-route-hosp', sosRequest.targetHospitalName);
  el('traffic-route-dist-pat', sosRequest.distanceKm + ' km');
  el('traffic-route-dist-hosp', '--');
  el('traffic-route-eta', sosRequest.etaMinutes + ' min');

  // Place markers
  if (state.maps.traffic) {
    // Ambulance marker
    placeTrafficAmbMarker(driverLat, driverLng, sosRequest.assignedAmbulanceId);

    // Patient marker
    if (trafficPatientMarker) trafficPatientMarker.remove();
    const patIcon = L.divIcon({
      html: '<div style="background:#f97316;color:white;padding:5px 10px;border-radius:50px;font-size:12px;font-weight:800;box-shadow:0 0 0 4px rgba(249,115,22,0.3);white-space:nowrap;">🆘 Patient</div>',
      className: '', iconAnchor: [42, 14]
    });
    trafficPatientMarker = L.marker([sosRequest.lat, sosRequest.lng], { icon: patIcon })
      .addTo(state.maps.traffic).bindPopup('<b>🆘 Patient</b><br>' + sosRequest.patientName);

    // Hospital destination marker
    if (trafficHospitalMarker) trafficHospitalMarker.remove();
    const hospIcon = L.divIcon({
      html: '<div style="background:#10b981;color:white;padding:5px 10px;border-radius:50px;font-size:12px;font-weight:800;box-shadow:0 0 0 4px rgba(16,185,129,0.3);white-space:nowrap;">🏥 ' + sosRequest.targetHospitalName + '</div>',
      className: '', iconAnchor: [60, 14]
    });
    trafficHospitalMarker = L.marker([sosRequest.targetHospitalLat, sosRequest.targetHospitalLng], { icon: hospIcon })
      .addTo(state.maps.traffic).bindPopup('<b>🏥 ' + sosRequest.targetHospitalName + '</b>');

    // Draw route
    drawTrafficRoute(driverLat, driverLng, sosRequest.targetHospitalLat, sosRequest.targetHospitalLng);
  }

  showToast('🚨 Emergency Route Active', 'Ambulance ' + sosRequest.assignedAmbulanceId + ' heading to ' + sosRequest.targetHospitalName, 'danger', 10000);
  loadActiveEmergencies();
}

// ─── Traffic: live driver location ────────────────────────────
function handleTrafficDriverLocation(data) {
  if (state.user.role !== 'traffic') return;

  placeTrafficAmbMarker(data.driverLat, data.driverLng, data.vehicleId);
  drawTrafficRoute(data.driverLat, data.driverLng, data.hospitalLat, data.hospitalLng);

  const el = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
  el('traffic-route-dist-pat', data.distToPatientKm + ' km');
  el('traffic-route-dist-hosp', data.distToHospitalKm + ' km');
  el('traffic-route-eta', data.etaToHospitalMin + ' min');
}

// ─── Traffic: SOS completed ───────────────────────────────────
function handleTrafficSOSCompleted(data) {
  if (state.user.role !== 'traffic') return;

  if (trafficAmbulanceMarker) { trafficAmbulanceMarker.remove(); trafficAmbulanceMarker = null; }
  if (trafficPatientMarker) { trafficPatientMarker.remove(); trafficPatientMarker = null; }
  if (trafficHospitalMarker) { trafficHospitalMarker.remove(); trafficHospitalMarker = null; }
  if (trafficRoute && state.maps.traffic) { state.maps.traffic.removeLayer(trafficRoute); trafficRoute = null; }

  const routeCard = document.getElementById('traffic-route-card');
  if (routeCard) routeCard.classList.add('hidden');

  document.getElementById('ticker-text').textContent = 'No active emergencies — All clear';
  trafficActiveSOS = null;

  // Reset all junctions to red
  trafficJunctions.forEach(j => { j.state = 'red'; updateJunctionMarker(j.id, 'red'); });

  showToast('✅ Route Cleared', 'Emergency resolved. All junctions reset.', 'success', 6000);
  loadActiveEmergencies();
}

// ─── Place/move the ambulance marker on traffic map ───────────
function placeTrafficAmbMarker(lat, lng, vehicleId) {
  if (!state.maps.traffic || !Number.isFinite(lat) || !Number.isFinite(lng)) return;
  if (trafficAmbulanceMarker) {
    trafficAmbulanceMarker.setLatLng([lat, lng]);
  } else {
    const icon = L.divIcon({
      html: '<div style="background:#dc2626;color:white;padding:6px 12px;border-radius:50px;font-size:13px;font-weight:800;box-shadow:0 0 0 5px rgba(220,38,38,0.3),0 4px 16px rgba(220,38,38,0.6);white-space:nowrap;animation:blink 1s infinite;">🚑 ' + (vehicleId || 'AMB') + '</div>',
      className: '', iconAnchor: [50, 16]
    });
    trafficAmbulanceMarker = L.marker([lat, lng], { icon }).addTo(state.maps.traffic)
      .bindPopup('<b>🚑 ' + vehicleId + '</b><br>Active Emergency');
  }
}

// ─── Draw route line on traffic map ───────────────────────────
function drawTrafficRoute(fromLat, fromLng, toLat, toLng) {
  const map = state.maps.traffic;
  if (!map) return;

  if (trafficRoute) { map.removeLayer(trafficRoute); trafficRoute = null; }

  trafficRoute = L.polyline(
    [[fromLat, fromLng], [toLat, toLng]],
    { color: '#dc2626', weight: 5, opacity: 0.85, dashArray: '10, 6' }
  ).addTo(map);

  map.fitBounds([[fromLat, fromLng], [toLat, toLng]], { padding: [80, 80] });

  const url = 'https://router.project-osrm.org/route/v1/driving/' +
    fromLng + ',' + fromLat + ';' + toLng + ',' + toLat +
    '?overview=full&geometries=geojson';
  fetch(url)
    .then(r => r.json())
    .then(data => {
      if (!data.routes || !data.routes[0]) return;
      if (trafficRoute) { map.removeLayer(trafficRoute); }
      const coords = data.routes[0].geometry.coordinates.map(c => [c[1], c[0]]);
      trafficRoute = L.polyline(coords, { color: '#dc2626', weight: 6, opacity: 0.9 }).addTo(map);
    })
    .catch(() => {});
}


// ═════════════════════════════════════════════════════════════
//  HOSPITAL DASHBOARD
// ═════════════════════════════════════════════════════════════
function initHospitalDashboard() {
  showPage('hospital-dashboard');

  document.getElementById('hospital-user-info').textContent = `👤 ${state.user.name}`;
  document.getElementById('hospital-staff-name').textContent = state.user.name;
  document.getElementById('hospital-dept').textContent = state.user.department || 'Emergency';
  document.getElementById('hospital-logout').addEventListener('click', logout);

  document.getElementById('hospital-center-map').addEventListener('click', () => {
    if (state.maps.hospital && state.myHospital) {
      state.maps.hospital.setView([state.myHospital.lat, state.myHospital.lng], 14);
    }
  });

  setTimeout(async () => {
    const hospitals = await loadHospitals();
    state.hospitals = hospitals;
    const myHosp = hospitals.find(h => h.id === state.user.hospitalId) || hospitals[0];
    state.myHospital = myHosp;

    document.getElementById('hospital-name-display').textContent = myHosp.name;
    document.getElementById('hospital-beds').textContent = myHosp.beds;

    initHospitalMap(myHosp);
    loadHospitalEvents();
  }, 300);
}

function initHospitalMap(myHosp) {
  const map = L.map('hospital-map', {
    center: [myHosp.lat, myHosp.lng],
    zoom: 13,
    zoomControl: false
  });

  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19
  }).addTo(map);

  L.control.zoom({ position: 'bottomright' }).addTo(map);

  state.maps.hospital = map;
  state.markers.hospitalAmbs = {};

  // Mark my hospital
  const myIcon = L.divIcon({
    html: `<div style="background:#00e5ff;color:#000;padding:6px 10px;border-radius:8px;font-size:12px;font-weight:800;box-shadow:0 0 20px rgba(0,229,255,0.5)">🏥 ${myHosp.name.split(' ')[0]} (YOU)</div>`,
    className: '', iconAnchor: [0, 0]
  });
  L.marker([myHosp.lat, myHosp.lng], { icon: myIcon }).addTo(map)
    .bindPopup(`<b>🏥 ${myHosp.name}</b><br>${myHosp.address}`);

  // Mark other hospitals
  if (state.hospitals) {
    state.hospitals.filter(h => h.id !== myHosp.id).forEach(h => addHospitalMarker(h, 'hospital'));
  }
}

function handleHospitalAlert(data) {
  if (data.hospitalId !== state.user.hospitalId && !(!state.user.hospitalId && data.hospitalId === 'h1')) {
    // Not for this hospital — but still show general notification
    showToast('ℹ️ Info', `Ambulance heading to another hospital`, 'info', 4000);
    return;
  }

  const sosEvent = data.sosEvent;

  // Show incoming alert card
  const alertCard = document.getElementById('hospital-incoming-alert');
  alertCard.classList.remove('hidden');

  document.getElementById('hospital-alert-vehicle').textContent = `Vehicle: ${sosEvent.vehicleId}`;
  document.getElementById('hospital-eta-num').textContent = sosEvent.etaMinutes;
  document.getElementById('hospital-alert-dist').textContent = `${sosEvent.distanceKm} km`;
  document.getElementById('hospital-alert-amb').textContent = sosEvent.vehicleId;
  document.getElementById('hospital-alert-driver').textContent = sosEvent.driverName;

  // Update nav prep status
  document.querySelector('#hospital-prep-status .status-dot').className = 'status-dot sos';
  document.getElementById('hospital-bay-status').textContent = 'INCOMING EMERGENCY';

  // Draw route
  if (state.myHospital && state.maps.hospital) {
    drawRoute(sosEvent.lat, sosEvent.lng, state.myHospital.lat, state.myHospital.lng, 'hospital');

    // Add ambulance marker
    const icon = L.divIcon({
      html: `<div style="background:#ff3d3d;color:white;padding:4px 8px;border-radius:6px;font-size:11px;font-weight:700;animation:blink 0.8s infinite">🚑 ${sosEvent.vehicleId}</div>`,
      className: '', iconAnchor: [0, 0]
    });
    if (state.markers.hospitalAmbs[sosEvent.vehicleId]) {
      state.markers.hospitalAmbs[sosEvent.vehicleId].setLatLng([sosEvent.lat, sosEvent.lng]);
    } else {
      state.markers.hospitalAmbs[sosEvent.vehicleId] = L.marker([sosEvent.lat, sosEvent.lng], { icon })
        .addTo(state.maps.hospital);
    }
    state.maps.hospital.fitBounds([
      [sosEvent.lat, sosEvent.lng],
      [state.myHospital.lat, state.myHospital.lng]
    ], { padding: [40, 40] });
  }

  showToast('🚨 INCOMING AMBULANCE', `${sosEvent.vehicleId} en route — ETA: ${sosEvent.etaMinutes} min!`, 'danger', 15000);
  loadHospitalEvents();
}

async function loadHospitalEvents() {
  try {
    const events = await API.get('/api/sos-events');
    const list = document.getElementById('hospital-event-list');

    if (events.length === 0) {
      list.innerHTML = '<div class="empty-state"><span>📋</span><p>No events yet</p></div>';
      return;
    }

    list.innerHTML = events.slice(0, 8).map(e => `
      <div class="event-item">
        <span class="ei-icon">${e.status === 'resolved' ? '✅' : '🚨'}</span>
        <div class="ei-info">
          <span class="ei-title">${e.vehicleId} → ${e.targetHospitalName}</span>
          <span class="ei-sub">${new Date(e.triggeredAt).toLocaleTimeString()}</span>
          <span class="ei-eta" style="color:${e.status === 'resolved' ? '#10b981' : '#ff3d3d'}">${e.status.toUpperCase()}</span>
        </div>
      </div>
    `).join('');
  } catch (e) { }
}

// ─── Hospital: track active patient SOS assigned to this hospital ──
let hospitalActiveSOS = null;       // current sosRequest object
let hospitalAmbulanceMarker = null; // Leaflet marker for the incoming ambulance
let hospitalPatientMarker = null;   // Leaflet marker for the patient
let hospitalRoute = null;           // Leaflet polyline (driver → hospital)

function handleHospitalSOSIncoming(data) {
  if (state.user.role !== 'hospital') return;
  const { sosRequest, driverLat, driverLng } = data;
  hospitalActiveSOS = sosRequest;

  // Update status bar
  const statusDot = document.querySelector('#hospital-prep-status .status-dot');
  if (statusDot) statusDot.className = 'status-dot sos';
  const bayStatus = document.getElementById('hospital-bay-status');
  if (bayStatus) bayStatus.textContent = 'INCOMING AMBULANCE';

  // Show incoming event card
  showHospitalIncomingCard(sosRequest, driverLat, driverLng);

  // Place markers on map
  placeHospitalAmbulanceMarker(driverLat, driverLng, sosRequest.assignedAmbulanceId);
  placeHospitalPatientMarker(sosRequest.lat, sosRequest.lng);
  drawHospitalIncomingRoute(driverLat, driverLng);

  showToast('🚨 INCOMING SOS', 'Ambulance ' + sosRequest.assignedAmbulanceId + ' dispatched for patient ' + sosRequest.patientName + '!', 'danger', 12000);
}

function handleHospitalSOSAccepted(data) {
  if (state.user.role !== 'hospital') return;
  const { sosRequest, driverLat, driverLng } = data;
  hospitalActiveSOS = sosRequest;

  showHospitalIncomingCard(sosRequest, driverLat, driverLng);
  if (driverLat && driverLng) {
    placeHospitalAmbulanceMarker(driverLat, driverLng, sosRequest.assignedAmbulanceId);
  }

  showToast('✅ Driver Accepted', 'Driver ' + sosRequest.assignedDriverName + ' is picking up the patient.', 'success', 8000);
}

function handleHospitalDriverLocation(data) {
  if (state.user.role !== 'hospital') return;
  if (!state.maps.hospital) return;

  // Move ambulance marker
  placeHospitalAmbulanceMarker(data.driverLat, data.driverLng, data.vehicleId);

  // Update route to hospital
  drawHospitalIncomingRoute(data.driverLat, data.driverLng);

  // Update the info card with live ETA
  const etaEl = document.getElementById('hosp-incoming-eta');
  const distEl = document.getElementById('hosp-incoming-dist');
  const distPatEl = document.getElementById('hosp-incoming-dist-patient');
  if (etaEl) etaEl.textContent = data.etaToHospitalMin + ' min';
  if (distEl) distEl.textContent = data.distToHospitalKm + ' km';
  if (distPatEl) distPatEl.textContent = data.distToPatientKm + ' km from patient';
}

function handleHospitalSOSCompleted(data) {
  if (state.user.role !== 'hospital') return;

  // Clean up markers and route
  if (hospitalAmbulanceMarker) { hospitalAmbulanceMarker.remove(); hospitalAmbulanceMarker = null; }
  if (hospitalPatientMarker) { hospitalPatientMarker.remove(); hospitalPatientMarker = null; }
  if (hospitalRoute && state.maps.hospital) { state.maps.hospital.removeLayer(hospitalRoute); hospitalRoute = null; }

  // Remove the incoming card
  const card = document.getElementById('hosp-incoming-card');
  if (card) card.remove();

  // Reset status bar
  const statusDot = document.querySelector('#hospital-prep-status .status-dot');
  if (statusDot) statusDot.className = 'status-dot';
  const bayStatus = document.getElementById('hospital-bay-status');
  if (bayStatus) bayStatus.textContent = 'Standby';

  hospitalActiveSOS = null;

  showToast('✅ Patient Delivered', 'Ambulance ' + data.vehicleId + ' has completed the mission.', 'success', 8000);
  loadHospitalEvents();
}

// ─── Place / move ambulance marker on hospital map ────────────
function placeHospitalAmbulanceMarker(lat, lng, vehicleId) {
  if (!state.maps.hospital || !Number.isFinite(lat) || !Number.isFinite(lng)) return;
  if (hospitalAmbulanceMarker) {
    hospitalAmbulanceMarker.setLatLng([lat, lng]);
  } else {
    const icon = L.divIcon({
      html: '<div style="background:#dc2626;color:white;padding:6px 12px;border-radius:50px;font-size:13px;font-weight:800;box-shadow:0 0 0 4px rgba(220,38,38,0.3), 0 4px 16px rgba(220,38,38,0.6);white-space:nowrap;animation:blink 1s infinite;">🚑 ' + (vehicleId || 'AMB') + '</div>',
      className: '', iconAnchor: [50, 16]
    });
    hospitalAmbulanceMarker = L.marker([lat, lng], { icon }).addTo(state.maps.hospital)
      .bindPopup('<b>🚑 ' + vehicleId + '</b><br>Incoming ambulance');
  }
}

// ─── Place patient marker on hospital map ─────────────────────
function placeHospitalPatientMarker(lat, lng) {
  if (!state.maps.hospital || !Number.isFinite(lat) || !Number.isFinite(lng)) return;
  if (hospitalPatientMarker) {
    hospitalPatientMarker.setLatLng([lat, lng]);
  } else {
    const icon = L.divIcon({
      html: '<div style="background:#f97316;color:white;padding:6px 12px;border-radius:50px;font-size:13px;font-weight:800;box-shadow:0 0 0 4px rgba(249,115,22,0.3);white-space:nowrap;">🆘 Patient</div>',
      className: '', iconAnchor: [42, 16]
    });
    hospitalPatientMarker = L.marker([lat, lng], { icon }).addTo(state.maps.hospital)
      .bindPopup('<b>🆘 Patient Location</b><br>Awaiting pickup');
  }
}

// ─── Draw/update route from driver to this hospital ───────────
function drawHospitalIncomingRoute(driverLat, driverLng) {
  const map = state.maps.hospital;
  if (!map || !state.myHospital) return;

  if (hospitalRoute) { map.removeLayer(hospitalRoute); hospitalRoute = null; }

  const hospLat = state.myHospital.lat;
  const hospLng = state.myHospital.lng;

  hospitalRoute = L.polyline(
    [[driverLat, driverLng], [hospLat, hospLng]],
    { color: '#dc2626', weight: 5, opacity: 0.85, dashArray: '10, 6' }
  ).addTo(map);

  // Fit map to show ambulance + hospital
  map.fitBounds([[driverLat, driverLng], [hospLat, hospLng]], { padding: [60, 60] });

  // Try OSRM for real road route
  const url = 'https://router.project-osrm.org/route/v1/driving/' +
    driverLng + ',' + driverLat + ';' + hospLng + ',' + hospLat +
    '?overview=full&geometries=geojson';
  fetch(url)
    .then(r => r.json())
    .then(data => {
      if (!data.routes || !data.routes[0]) return;
      if (hospitalRoute) { map.removeLayer(hospitalRoute); }
      const coords = data.routes[0].geometry.coordinates.map(c => [c[1], c[0]]);
      hospitalRoute = L.polyline(coords, { color: '#dc2626', weight: 6, opacity: 0.9 }).addTo(map);
    })
    .catch(() => {});
}

// ─── Incoming SOS info card on hospital panel ─────────────────
function showHospitalIncomingCard(sosReq, driverLat, driverLng) {
  const old = document.getElementById('hosp-incoming-card');
  if (old) old.remove();

  const distToHosp = (state.myHospital && driverLat && driverLng)
    ? clientHaversine(driverLat, driverLng, state.myHospital.lat, state.myHospital.lng).toFixed(1)
    : '--';
  const etaToHosp = distToHosp !== '--' ? Math.max(1, Math.round((distToHosp / 40) * 60)) : '--';
  const distToPatient = (driverLat && driverLng)
    ? clientHaversine(driverLat, driverLng, sosReq.lat, sosReq.lng).toFixed(1)
    : sosReq.distanceKm;

  const card = document.createElement('div');
  card.id = 'hosp-incoming-card';
  card.className = 'panel-card';
  card.style.cssText = 'border-left:4px solid #dc2626; animation: fadeIn 0.3s ease;';
  card.innerHTML =
    '<div class="card-header">' +
      '<span class="card-icon">🚨</span>' +
      '<h2>Incoming Emergency</h2>' +
      '<span class="sos-badge" style="background:#dc2626;animation:blink 1s infinite;">LIVE</span>' +
    '</div>' +
    '<div class="sos-details">' +
      '<div class="sos-detail-item"><span class="sd-label">Ambulance</span><span class="sd-value">' + sosReq.assignedAmbulanceId + '</span></div>' +
      '<div class="sos-detail-item"><span class="sd-label">Driver</span><span class="sd-value">' + sosReq.assignedDriverName + '</span></div>' +
      '<div class="sos-detail-item"><span class="sd-label">Patient</span><span class="sd-value">' + sosReq.patientName + '</span></div>' +
      '<div class="sos-detail-item"><span class="sd-label">Patient Phone</span><span class="sd-value">' + (sosReq.patientPhone || '--') + '</span></div>' +
      '<div class="sos-detail-item" style="border-top:1px solid rgba(255,255,255,0.1);padding-top:8px;margin-top:4px;">' +
        '<span class="sd-label">ETA to Hospital</span><span class="sd-value" id="hosp-incoming-eta" style="color:#dc2626;font-weight:800;font-size:16px;">' + etaToHosp + ' min</span></div>' +
      '<div class="sos-detail-item"><span class="sd-label">Distance</span><span class="sd-value" id="hosp-incoming-dist">' + distToHosp + ' km</span></div>' +
      '<div class="sos-detail-item"><span class="sd-label">Status</span><span class="sd-value" id="hosp-incoming-dist-patient">' + distToPatient + ' km from patient</span></div>' +
    '</div>';

  // Insert after event history card
  const eventCard = document.getElementById('hospital-event-list');
  if (eventCard && eventCard.parentNode) {
    eventCard.parentNode.parentNode.insertBefore(card, eventCard.parentNode);
  } else {
    const panel = document.querySelector('#hospital-dashboard .control-panel');
    if (panel) panel.prepend(card);
  }
}

// ═════════════════════════════════════════════════════════════
//  VEHICLE DASHBOARD
// ═════════════════════════════════════════════════════════════
function initVehicleDashboard() {
  showPage('vehicle-dashboard');

  document.getElementById('vehicle-user-info').textContent = `👤 ${state.user.name}`;
  document.getElementById('vehicle-driver-name').textContent = state.user.name;
  document.getElementById('vehicle-number-display').textContent = state.user.vehicleNo || 'MH-01-AB-1234';
  document.getElementById('vehicle-logout').addEventListener('click', logout);

  document.getElementById('vehicle-center-map').addEventListener('click', () => {
    if (state.maps.vehicle && state.vehicleLat) {
      state.maps.vehicle.setView([state.vehicleLat, state.vehicleLng], 14);
    }
  });

  setTimeout(() => {
    initVehicleMap();
    startVehicleGps();
    loadNearbyAmbulances();
    startVehicleLocationBroadcast();
  }, 300);
}

function initVehicleMap() {
  const map = L.map('vehicle-map', {
    center: [28.6139, 77.2090],  // Connaught Place, Delhi
    zoom: 13,
    zoomControl: false
  });

  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19
  }).addTo(map);

  L.control.zoom({ position: 'bottomright' }).addTo(map);

  state.maps.vehicle = map;
  state.markers.vehicleAmbs = {};

  loadHospitals().then(hospitals => {
    state.hospitals = hospitals;
    hospitals.forEach(h => addHospitalMarker(h, 'vehicle'));
  });
}

function startVehicleGps() {
  // Use simulated location for demo (Delhi NCR)
  state.vehicleLat = 28.6139 + (Math.random() - 0.5) * 0.04;
  state.vehicleLng = 77.2090 + (Math.random() - 0.5) * 0.04;

  if (navigator.geolocation) {
    navigator.geolocation.getCurrentPosition(pos => {
      state.vehicleLat = pos.coords.latitude;
      state.vehicleLng = pos.coords.longitude;
    }, () => { });
  }

  updateVehicleMapLocation();

  document.getElementById('vehicle-my-location').textContent =
    `${state.vehicleLat.toFixed(4)}, ${state.vehicleLng.toFixed(4)}`;
}

function updateVehicleMapLocation() {
  if (!state.maps.vehicle) return;

  const icon = L.divIcon({
    html: `<div style="background:#6366f1;color:white;padding:5px 8px;border-radius:6px;font-size:12px;font-weight:700;box-shadow:0 0 15px rgba(99,102,241,0.5)">🚗 ME</div>`,
    className: '', iconAnchor: [0, 0]
  });

  if (state.markers.myVehicle) {
    state.markers.myVehicle.setLatLng([state.vehicleLat, state.vehicleLng]);
  } else {
    state.markers.myVehicle = L.marker([state.vehicleLat, state.vehicleLng], { icon })
      .addTo(state.maps.vehicle)
      .bindPopup('<b>🚗 Your Vehicle</b>');
    state.maps.vehicle.setView([state.vehicleLat, state.vehicleLng], 14);
  }
}

async function loadNearbyAmbulances() {
  try {
    const result = await API.get('/api/ambulances');
    const list = document.getElementById('vehicle-nearby-list');

    if (!result.length) {
      list.innerHTML = '<div class="empty-state"><span>🟢</span><p>No ambulances in area</p></div>';
      return;
    }

    list.innerHTML = result.map(amb => `
      <div class="nearby-item">
        <span class="ei-icon">🚑</span>
        <div class="ei-info">
          <span class="ei-title">${amb.id}</span>
          <span class="ei-sub">Driver: ${amb.driverName}</span>
          <span class="ei-eta" style="color:${amb.status === 'sos' ? '#ff3d3d' : '#10b981'}">${amb.status.toUpperCase()}</span>
        </div>
      </div>
    `).join('');

    result.forEach(amb => {
      const isSos = amb.status === 'sos';
      const icon = L.divIcon({
        html: `<div style="background:${isSos ? '#ff3d3d' : '#f59e0b'};color:white;padding:4px 8px;border-radius:6px;font-size:11px;font-weight:700;box-shadow:0 2px 8px rgba(0,0,0,0.5)">🚑 ${amb.id}</div>`,
        className: '', iconAnchor: [0, 0]
      });
      if (state.markers.vehicleAmbs[amb.id]) {
        state.markers.vehicleAmbs[amb.id].setLatLng([amb.lat, amb.lng]);
      } else {
        state.markers.vehicleAmbs[amb.id] = L.marker([amb.lat, amb.lng], { icon })
          .addTo(state.maps.vehicle);
      }
    });
  } catch (e) { }
}

function handleVehicleAlert(data) {
  // Show emergency overlay briefly
  const overlay = document.getElementById('sos-overlay');
  document.getElementById('sos-overlay-message').textContent = data.message;

  if (state.user && state.user.role === 'vehicle') {
    overlay.classList.remove('hidden');
    setTimeout(() => overlay.classList.add('hidden'), 8000);

    // Show emergency card
    const emergCard = document.getElementById('vehicle-emergency-card');
    emergCard.classList.remove('hidden');
    document.getElementById('vehicle-alert-ambid').textContent = data.vehicleId;
    document.getElementById('vehicle-alert-hospital').textContent = data.hospitalName || 'Nearest Hospital';

    // Status
    document.querySelector('#vehicle-status-pill .status-dot').className = 'status-dot sos';
    document.getElementById('vehicle-status-text').textContent = 'ALERT ACTIVE';

    // Add to alert history
    state.vehicleAlertHistory.unshift({
      vehicleId: data.vehicleId,
      time: new Date().toLocaleTimeString(),
      hospital: data.hospitalName
    });
    updateVehicleAlertHistory();

    // Update nearby amb marker
    if (data.lat && data.lng && state.maps.vehicle) {
      const icon = L.divIcon({
        html: `<div style="background:#ff3d3d;color:white;padding:4px 8px;border-radius:6px;font-size:11px;font-weight:700;box-shadow:0 0 15px rgba(255,61,61,0.7)">🚨 ${data.vehicleId}</div>`,
        className: '', iconAnchor: [0, 0]
      });
      if (state.markers.vehicleAmbs[data.vehicleId]) {
        state.markers.vehicleAmbs[data.vehicleId].setLatLng([data.lat, data.lng]);
      } else {
        state.markers.vehicleAmbs[data.vehicleId] = L.marker([data.lat, data.lng], { icon })
          .addTo(state.maps.vehicle);
      }

      if (state.vehicleLat) {
        state.maps.vehicle.fitBounds([
          [state.vehicleLat, state.vehicleLng],
          [data.lat, data.lng]
        ], { padding: [40, 40] });
      }
    }

    loadNearbyAmbulances();
  }

  showToast('⚠️ AMBULANCE ALERT', data.message, 'danger', 10000);
}

function acknowledgeAlert() {
  document.getElementById('vehicle-emergency-card').classList.add('hidden');
  document.querySelector('#vehicle-status-pill .status-dot').className = 'status-dot active';
  document.getElementById('vehicle-status-text').textContent = 'MONITORING';
  showToast('✅ Acknowledged', 'Thank you for giving way to the ambulance!', 'success', 4000);
}

function updateVehicleAlertHistory() {
  const hist = document.getElementById('vehicle-alert-history');
  if (state.vehicleAlertHistory.length === 0) {
    hist.innerHTML = '<div class="empty-state"><span>🔔</span><p>No alerts received</p></div>';
    return;
  }
  hist.innerHTML = state.vehicleAlertHistory.slice(0, 5).map(a => `
    <div class="history-item">
      <span class="ei-icon">🚨</span>
      <div class="ei-info">
        <span class="ei-title">${a.vehicleId} → ${a.hospital}</span>
        <span class="ei-sub">${a.time}</span>
      </div>
    </div>
  `).join('');
}


// ═════════════════════════════════════════════════════════════
//  GLOBAL SOCKET HANDLERS
// ═════════════════════════════════════════════════════════════
function handleLocationUpdate(data) {
  const { vehicleId, lat, lng, status, etaUpdate, sosEventId } = data;

  // Update driver's own ETA if active SOS
  if (state.user && state.user.role === 'driver' &&
    state.activeSosEvent && state.activeSosEvent.id === sosEventId) {
    if (etaUpdate) {
      document.getElementById('driver-distance').textContent = `${etaUpdate.distanceKm} km`;
      document.getElementById('driver-eta').textContent = `${etaUpdate.etaMinutes} min`;
    }
  }

  // Update hospital incoming ETA
  if (state.user && state.user.role === 'hospital' && etaUpdate) {
    document.getElementById('hospital-eta-num').textContent = etaUpdate.etaMinutes;
    document.getElementById('hospital-alert-dist').textContent = `${etaUpdate.distanceKm} km`;

    // Update marker on hospital map
    if (state.maps.hospital && state.markers.hospitalAmbs && state.markers.hospitalAmbs[vehicleId]) {
      state.markers.hospitalAmbs[vehicleId].setLatLng([lat, lng]);
    }
  }

  // Update traffic map
  if (state.user && state.user.role === 'traffic' && state.maps.traffic) {
    if (state.markers.trafficAmbs && state.markers.trafficAmbs[vehicleId]) {
      state.markers.trafficAmbs[vehicleId].setLatLng([lat, lng]);
    }
  }

  // Update vehicle map
  if (state.user && state.user.role === 'vehicle' && state.maps.vehicle) {
    if (state.markers.vehicleAmbs && state.markers.vehicleAmbs[vehicleId]) {
      state.markers.vehicleAmbs[vehicleId].setLatLng([lat, lng]);
    }
  }
}

function handleSosTriggered(data) {
  if (!state.user) return;
  const { sosEvent } = data;

  if (state.user.role === 'traffic') {
    handleTrafficAlert({
      type: 'CLEAR_ROUTE', vehicleId: sosEvent.vehicleId,
      lat: sosEvent.lat, lng: sosEvent.lng,
      targetHospital: { lat: sosEvent.targetHospitalLat, lng: sosEvent.targetHospitalLng, name: sosEvent.targetHospitalName },
      message: data.message
    });
  } else if (state.user.role === 'hospital') {
    handleHospitalAlert({ hospitalId: sosEvent.targetHospitalId, sosEvent });
  } else if (state.user.role === 'vehicle') {
    handleVehicleAlert({ vehicleId: sosEvent.vehicleId, lat: sosEvent.lat, lng: sosEvent.lng, hospitalName: sosEvent.targetHospitalName, message: data.message });
  } else {
    showToast('🚨 Emergency Alert', data.message, 'danger', 8000);
  }
}

function handleSosResolved(data) {
  if (!state.user) return;
  if (state.user.role === 'hospital') {
    document.getElementById('hospital-incoming-alert').classList.add('hidden');
    document.querySelector('#hospital-prep-status .status-dot').className = 'status-dot idle';
    document.getElementById('hospital-bay-status').textContent = 'Standby';
    if (state.routes.hospital) {
      state.maps.hospital.removeLayer(state.routes.hospital);
      state.routes.hospital = null;
    }
    loadHospitalEvents();
    showToast('✅ Emergency Resolved', `Ambulance ${data.vehicleId} has arrived`, 'success');
  }
  if (state.user.role === 'traffic') {
    document.getElementById('ticker-text').textContent = 'No active emergencies — All clear';
    loadActiveEmergencies();
    if (state.routes.traffic) {
      state.maps.traffic.removeLayer(state.routes.traffic);
      state.routes.traffic = null;
    }
    showToast('✅ Resolved', `Emergency cleared for ${data.vehicleId}`, 'success');
  }
  if (state.user.role === 'vehicle') {
    document.getElementById('vehicle-emergency-card').classList.add('hidden');
  }
}

function handleCurrentSos(events) {
  if (!state.user) return;
  events.forEach(e => {
    if (state.user.role === 'traffic') {
      updateTrafficEmergencyPanel(events);
    }
    if (state.user.role === 'hospital' && e.targetHospitalId === state.user.hospitalId) {
      handleHospitalAlert({ hospitalId: e.targetHospitalId, sosEvent: e });
    }
  });
}

function handleAmbulancesPositions(ambulances) {
  if (!state.user) return;
  if (state.user.role === 'traffic') {
    ambulances.forEach(a => updateTrafficAmbulanceMarker(a));
  }
}


// ═════════════════════════════════════════════════════════════
//  MAP UTILITIES
// ═════════════════════════════════════════════════════════════
function drawRoute(fromLat, fromLng, toLat, toLng, mapKey) {
  const map = state.maps[mapKey];
  if (!map) return;

  // Remove existing route
  if (state.routes[mapKey]) {
    map.removeLayer(state.routes[mapKey]);
  }

  // Try OSRM routing, fallback to straight line
  const routeColor = mapKey === 'driver' ? '#ff3d3d' : (mapKey === 'traffic' ? '#f59e0b' : '#3b82f6');

  // Use straight line as a reliable fallback
  const latlngs = [[fromLat, fromLng], [toLat, toLng]];
  const line = L.polyline(latlngs, {
    color: routeColor,
    weight: 4,
    opacity: 0.8,
    dashArray: '10, 5'
  }).addTo(map);

  state.routes[mapKey] = line;

  // Try to get a real OSRM route
  const url = `https://router.project-osrm.org/route/v1/driving/${fromLng},${fromLat};${toLng},${toLat}?overview=full&geometries=geojson`;

  fetch(url)
    .then(r => r.json())
    .then(data => {
      if (data.routes && data.routes[0]) {
        map.removeLayer(line);
        const coords = data.routes[0].geometry.coordinates.map(c => [c[1], c[0]]);
        const realRoute = L.polyline(coords, {
          color: routeColor,
          weight: 5,
          opacity: 0.85
        }).addTo(map);
        state.routes[mapKey] = realRoute;

        if (mapKey === 'driver' && state.activeSosEvent) {
          API.post('/api/sos/route', {
            vehicleId: state.user.vehicleId || 'AMB-001',
            route: coords
          });
        }
      }
    })
    .catch(() => { });  // Keep straight line if routing fails
}

function addHospitalMarker(h, mapKey) {
  const map = state.maps[mapKey];
  if (!map) return;

  const icon = L.divIcon({
    html: `<div style="background:#10b981;color:white;padding:4px 8px;border-radius:6px;font-size:11px;font-weight:700;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,0.5)">🏥 ${h.name.split(' ')[0]}</div>`,
    className: '', iconAnchor: [0, 0]
  });
  L.marker([h.lat, h.lng], { icon }).addTo(map)
    .bindPopup(`<b>🏥 ${h.name}</b><br>${h.address}`);
}

async function loadHospitals() {
  if (state.hospitals) return state.hospitals;
  try {
    const h = await API.get('/api/hospitals');
    state.hospitals = h;
    return h;
  } catch (e) {
    return [];
  }
}


// ═════════════════════════════════════════════════════════════
//  LOGOUT
// ═════════════════════════════════════════════════════════════
function logout() {
  // Cleanup
  if (state.gpsWatchId) navigator.geolocation.clearWatch(state.gpsWatchId);
  if (state.simInterval) clearInterval(state.simInterval);
  if (state.socket) state.socket.disconnect();

  // Reset state
  Object.assign(state, {
    token: null, user: null, role: 'driver',
    socket: null, activeSosEvent: null,
    driverLat: null, driverLng: null,
    gpsWatchId: null, gpsSimulating: false,
    simInterval: null, maps: {}, markers: {}, routes: {},
    hospitals: null, driverStats: { total: 0, resolved: 0 },
    trafficStats: { alertsToday: 0 }, vehicleAlertHistory: []
  });

  showPage('login-page');
  document.getElementById('username').value = '';
  document.getElementById('password').value = '';
  const loginBtn = document.getElementById('login-btn');
  loginBtn.innerHTML = '<span class="btn-text">Sign In & Enter System</span><span class="btn-icon">→</span>';
  loginBtn.disabled = false;
  document.getElementById('login-error').classList.add('hidden');
  document.querySelectorAll('.role-card').forEach(c => c.classList.remove('active'));
  document.querySelector('.role-card[data-role="driver"]').classList.add('active');
  state.role = 'driver';
  document.getElementById('demo-creds').textContent = credHints['driver'];
}


// ═════════════════════════════════════════════════════════════
//  HOSPITAL MAP FIX (correct syntax error)
// ═════════════════════════════════════════════════════════════
// Note: 'state.my hospital' above had a typo — fix by re-reading state.myHospital properly
// This is handled via the correct variable reference in the actual runtime.

// Auto-refresh for dashboards
setInterval(() => {
  if (!state.user) return;
  if (state.user.role === 'traffic') loadAmbulancePositions && loadAmbulancePositions();
  if (state.user.role === 'vehicle') loadNearbyAmbulances && loadNearbyAmbulances();
}, 15000);

// Backup driver location sync (watchPosition can pause in background tabs)
setInterval(() => {
  if (state.user && state.user.role === 'driver' && state.driverLat != null) {
    syncDriverLocationToServer(!!state.activeSosEvent);
  }
}, 5000);

console.log('🚑 SAERS App initialized');

// -------------------------------------------------------------
//  ALERT RADIUS SYSTEM
// -------------------------------------------------------------

// --- Create or move a radius sector on a given map ------------
function createOrUpdateRadiusCircle(mapKey, lat, lng, radiusMeters, heading = 0) {
  const map = state.maps[mapKey];
  if (!map) return;

  // Manual sector calculation (120 degrees forward)
  const points = [];
  points.push([lat, lng]); // Center

  const startAngle = heading - 20;
  const endAngle = heading + 20;
  const numPoints = 20; // Number of points to approximate the arc

  const R_EARTH = 6371000; // Earth radius in meters
  const latRad = lat * Math.PI / 180;
  const lngRad = lng * Math.PI / 180;

  for (let i = 0; i <= numPoints; i++) {
    const angle = (startAngle + (endAngle - startAngle) * i / numPoints);
    const angleRad = angle * Math.PI / 180;

    // Destination point calculation
    const distRatio = radiusMeters / R_EARTH;
    const destLatRad = Math.asin(Math.sin(latRad) * Math.cos(distRatio) +
      Math.cos(latRad) * Math.sin(distRatio) * Math.cos(angleRad));
    const destLngRad = lngRad + Math.atan2(Math.sin(angleRad) * Math.sin(distRatio) * Math.cos(latRad),
      Math.cos(distRatio) - Math.sin(latRad) * Math.sin(destLatRad));

    points.push([destLatRad * 180 / Math.PI, destLngRad * 180 / Math.PI]);
  }
  points.push([lat, lng]); // Back to center

  if (state.radiusCircles[mapKey]) {
    state.radiusCircles[mapKey].setLatLngs(points);
  } else {
    state.radiusCircles[mapKey] = L.polygon(points, {
      color: 'transparent',
      fillColor: '#ff3d3d',
      fillOpacity: 0.2,
      weight: 0,
      className: 'alert-radius-circle'
    }).addTo(map);

    state.radiusCircles[mapKey + '_inner'] = L.polygon(points, {
      color: 'transparent',
      fillColor: '#ff3d3d',
      fillOpacity: 0.1,
      weight: 0,
      className: 'alert-radius-circle'
    }).addTo(map);
  }

  // Update inner ring with 60% radius
  const innerPoints = [];
  innerPoints.push([lat, lng]);
  for (let i = 0; i <= numPoints; i++) {
    const angle = (startAngle + (endAngle - startAngle) * i / numPoints);
    const angleRad = angle * Math.PI / 180;
    const distRatio = (radiusMeters * 0.6) / R_EARTH;
    const destLatRad = Math.asin(Math.sin(latRad) * Math.cos(distRatio) +
      Math.cos(latRad) * Math.sin(distRatio) * Math.cos(angleRad));
    const destLngRad = lngRad + Math.atan2(Math.sin(angleRad) * Math.sin(distRatio) * Math.cos(latRad),
      Math.cos(distRatio) - Math.sin(latRad) * Math.sin(destLatRad));
    innerPoints.push([destLatRad * 180 / Math.PI, destLngRad * 180 / Math.PI]);
  }
  innerPoints.push([lat, lng]);
  if (state.radiusCircles[mapKey + '_inner']) {
    state.radiusCircles[mapKey + '_inner'].setLatLngs(innerPoints);
  }
}

// --- Remove radius circle from a map -------------------------
function removeRadiusCircle(mapKey) {
  const map = state.maps[mapKey];
  if (!map) return;
  ['', '_inner'].forEach(suffix => {
    const key = mapKey + suffix;
    if (state.radiusCircles[key]) {
      map.removeLayer(state.radiusCircles[key]);
      delete state.radiusCircles[key];
    }
  });
}

// --- Handle radius:update from server ------------------------
// Called when ambulance moves; updates circle on all role maps
function handleRadiusUpdate(data) {
  const { vehicleId, lat, lng, radius, active, heading } = data;

  if (!active) {
    // SOS resolved � remove circles from all maps
    ['driver', 'traffic', 'hospital', 'vehicle'].forEach(removeRadiusCircle);
    return;
  }

  if (!lat || !lng) return;

  // Update radius on every map the current user has open
  const role = state.user ? state.user.role : null;
  if (!role) return;

  // Don't update the driver's own circle here (driver manages it locally)
  if (role === 'traffic') createOrUpdateRadiusCircle('traffic', lat, lng, radius, heading || 0);
  if (role === 'hospital') createOrUpdateRadiusCircle('hospital', lat, lng, radius, heading || 0);
  if (role === 'vehicle') createOrUpdateRadiusCircle('vehicle', lat, lng, radius, heading || 0);

  // Update driver map too (for the driver's own SOS)
  if (role === 'driver' && state.activeSosEvent) {
    createOrUpdateRadiusCircle('driver', lat, lng, radius, heading || 0);
    // Update counter
    state.radiusUpdateCount++;
    const el = document.getElementById('driver-radius-updates');
    if (el) el.textContent = state.radiusUpdateCount;
  }
}

// --- Vehicle entered radius � triggered on vehicle clients ---
function handleRadiusEnter(data) {
  const { vehicleId, distanceMeters, message } = data;

  // Show distance on card
  const distEl = document.getElementById('vehicle-amb-distance');
  if (distEl) {
    const dist = distanceMeters >= 1000
      ? `${(distanceMeters / 1000).toFixed(1)} km`
      : `${distanceMeters} m`;
    distEl.textContent = dist;
  }

  // Show the emergency card
  document.getElementById('vehicle-emergency-card') &&
    document.getElementById('vehicle-emergency-card').classList.remove('hidden');
  document.getElementById('vehicle-alert-ambid') &&
    (document.getElementById('vehicle-alert-ambid').textContent = vehicleId);

  // Update status pill
  const statusDot = document.querySelector('#vehicle-status-pill .status-dot');
  if (statusDot) statusDot.className = 'status-dot sos';
  const statusText = document.getElementById('vehicle-status-text');
  if (statusText) statusText.textContent = 'ALERT ZONE';

  // Toast (styled as radius-alert)
  const icons = { danger: '??' };
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = 'toast danger radius-alert';
  toast.innerHTML = `
    <span class="toast-icon">??</span>
    <div class="toast-body">
      <div class="toast-title">AMBULANCE PROXIMITY ALERT!</div>
      <div class="toast-msg">${message}</div>
    </div>
  `;
  container.appendChild(toast);
  setTimeout(() => { toast.classList.add('fade-out'); setTimeout(() => toast.remove(), 300); }, 12000);

  // Browser notification if permission granted
  if ('Notification' in window && Notification.permission === 'granted') {
    new Notification('?? Ambulance Approaching!', {
      body: message,
      icon: '/favicon.ico'
    });
  }

  // Add to alert history
  const now = new Date().toLocaleTimeString();
  state.vehicleAlertHistory.unshift({ time: now, vehicleId, distanceMeters, type: 'RADIUS_ENTER' });
  updateVehicleAlertHistory();

  showPage('vehicle-dashboard');
}

// --- Vehicle left radius --------------------------------------
function handleRadiusExit(data) {
  const { vehicleId } = data;

  // Reset status pill
  const statusDot = document.querySelector('#vehicle-status-pill .status-dot');
  if (statusDot) statusDot.className = 'status-dot idle';
  const statusText = document.getElementById('vehicle-status-text');
  if (statusText) statusText.textContent = 'MONITORING';

  // Update distance display
  const distEl = document.getElementById('vehicle-amb-distance');
  if (distEl) distEl.textContent = 'out of range';

  showToast('? All Clear', `Ambulance ${vehicleId} has moved out of your alert zone.`, 'success', 5000);

  // Add to history
  const now = new Date().toLocaleTimeString();
  state.vehicleAlertHistory.unshift({ time: now, vehicleId, type: 'RADIUS_EXIT' });
  updateVehicleAlertHistory();
}

// --- Helper to re-render alert history -----------------------
function updateVehicleAlertHistory() {
  const list = document.getElementById('vehicle-alert-history');
  if (!list) return;
  if (state.vehicleAlertHistory.length === 0) {
    list.innerHTML = '<div class="empty-state"><span>??</span><p>No alerts received</p></div>';
    return;
  }
  list.innerHTML = state.vehicleAlertHistory.slice(0, 10).map(a => `
    <div class="history-item">
      <span class="ei-icon">${a.type === 'RADIUS_ENTER' ? '??' : '?'}</span>
      <div class="ei-info">
        <span class="ei-title">${a.type === 'RADIUS_ENTER' ? 'Entered Radius' : 'Left Radius'}: ${a.vehicleId}</span>
        <span class="ei-sub">${a.time}${a.distanceMeters ? ' � ' + (a.distanceMeters >= 1000 ? (a.distanceMeters / 1000).toFixed(1) + 'km' : a.distanceMeters + 'm') + ' away' : ''}</span>
      </div>
    </div>
  `).join('');
}

// --- Radius preset buttons ------------------------------------
function setRadiusPreset(meters) {
  state.alertRadius = meters;
  const slider = document.getElementById('driver-radius-slider');
  if (slider) slider.value = meters;
  const display = document.getElementById('driver-radius-display');
  if (display) {
    display.textContent = meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${meters} m`;
  }
  if (state.radiusCircles.driver) state.radiusCircles.driver.setRadius(meters);

  // Update preset button active states
  document.querySelectorAll('.radius-preset-btn').forEach(btn => {
    btn.classList.toggle('active', parseInt(btn.textContent) === meters ||
      (btn.textContent === '1 km' && meters === 1000) ||
      (btn.textContent === '2 km' && meters === 2000) ||
      (btn.textContent === '5 km' && meters === 5000) ||
      (btn.textContent === '500m' && meters === 500));
  });

  if (state.activeSosEvent) {
    API.post('/api/sos/radius', { vehicleId: state.user.vehicleId || 'AMB-001', radius: meters });
  }
}

// --- Request browser notifications permission -----------------
if ('Notification' in window && Notification.permission === 'default') {
  Notification.requestPermission();
}

// --- Vehicle GPS broadcasting to server ----------------------
// Sends vehicle user location to server so radius checks can be done
function startVehicleLocationBroadcast() {
  if (!state.socket || !state.user || state.user.role !== 'vehicle') return;

  const sendLocation = () => {
    if (!state.vehicleLat || !state.vehicleLng) return;
    state.socket.emit('vehicle:location', {
      userId: state.user.id,
      lat: state.vehicleLat,
      lng: state.vehicleLng
    });
  };

  // Send immediately and then every 5 seconds
  sendLocation();
  setInterval(sendLocation, 5000);
}

// ═════════════════════════════════════════════════════════════
//  ALERT RADIUS SYSTEM

// ══════════════════════════════════════════════════════════════
//  PATIENT SOS DASHBOARD
// ══════════════════════════════════════════════════════════════

const patientState = {
  sosRequestId: null,
  locationWatchId: null,
  patientMarkerOnMap: null,
  ambulanceMarkerOnMap: null
};

function initPatientDashboard() {
  showPage('patient-dashboard');
  document.getElementById('patient-user-info').textContent = `👤 ${state.user.name}`;
  document.getElementById('patient-welcome-name').textContent = `Hello, ${state.user.name}`;
  document.getElementById('patient-logout').addEventListener('click', logout);
  document.getElementById('patient-center-map').addEventListener('click', () => {
    if (state.maps.patient && state.vehicleLat) {
      state.maps.patient.setView([state.vehicleLat, state.vehicleLng], 15);
    }
  });
  setTimeout(() => {
    initPatientMap();
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(pos => {
        state.vehicleLat = pos.coords.latitude;
        state.vehicleLng = pos.coords.longitude;
        if (state.maps.patient) state.maps.patient.setView([state.vehicleLat, state.vehicleLng], 15);
        updatePatientSelfMarker(state.vehicleLat, state.vehicleLng);
      }, () => {
        // High accuracy failed — try network/IP location
        navigator.geolocation.getCurrentPosition(pos => {
          state.vehicleLat = pos.coords.latitude;
          state.vehicleLng = pos.coords.longitude;
          if (state.maps.patient) state.maps.patient.setView([state.vehicleLat, state.vehicleLng], 15);
          updatePatientSelfMarker(state.vehicleLat, state.vehicleLng);
          showToast('GPS', 'Using network-based location.', 'info', 4000);
        }, () => {
          showToast('GPS', 'Could not determine your location. Use manual address entry.', 'warning', 6000);
        }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 });
      }, { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 });
    }
  }, 300);
}

function initPatientMap() {
  const map = L.map('patient-map', { center: [28.6139, 77.2090], zoom: 13, zoomControl: false });
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  state.maps.patient = map;
  loadHospitals().then(hospitals => hospitals.forEach(h => addHospitalMarker(h, 'patient')));
}

function updatePatientSelfMarker(lat, lng) {
  if (!state.maps.patient) return;
  if (patientState.patientMarkerOnMap) {
    patientState.patientMarkerOnMap.setLatLng([lat, lng]);
  } else {
    const icon = L.divIcon({
      html: '<div style="background:#6366f1;color:white;padding:6px 10px;border-radius:50px;font-size:13px;font-weight:700;box-shadow:0 0 16px rgba(99,102,241,0.7)">You</div>',
      className: '', iconAnchor: [30, 16]
    });
    patientState.patientMarkerOnMap = L.marker([lat, lng], { icon }).addTo(state.maps.patient).bindPopup('Your Location');
    state.maps.patient.setView([lat, lng], 15);
  }
}

async function patientTriggerSOS(mode) {
  const btn = document.getElementById('patient-call-btn');
  btn.disabled = true;

  if (mode === 'manual') {
    const addr = document.getElementById('patient-manual-address').value.trim();
    if (!addr) {
      showToast('Error', 'Please enter a pickup address.', 'warning');
      btn.disabled = false;
      return;
    }
    document.getElementById('patient-sos-sublabel').textContent = 'Looking up address...';
    try {
      const res = await fetch('https://nominatim.openstreetmap.org/search?format=json&q=' + encodeURIComponent(addr));
      const data = await res.json();
      if (data && data.length > 0) {
        const lat = parseFloat(data[0].lat);
        const lng = parseFloat(data[0].lon);
        sendPatientSOSRequest(lat, lng);
      } else {
        showToast('Error', 'Address not found. Please try again.', 'danger');
        btn.disabled = false;
        document.getElementById('patient-sos-sublabel').textContent = 'TAP TO ACTIVATE SOS';
      }
    } catch (err) {
      showToast('Error', 'Failed to look up address.', 'danger');
      btn.disabled = false;
      document.getElementById('patient-sos-sublabel').textContent = 'TAP TO ACTIVATE SOS';
    }
    return;
  }

  document.getElementById('patient-sos-sublabel').textContent = 'Getting GPS...';
  if (!navigator.geolocation) {
    showToast('Error', 'Geolocation not supported. Use manual address entry.', 'danger');
    btn.disabled = false;
    document.getElementById('patient-sos-sublabel').textContent = 'TAP TO ACTIVATE SOS';
    return;
  }
  navigator.geolocation.getCurrentPosition(async (position) => {
    sendPatientSOSRequest(position.coords.latitude, position.coords.longitude);
  }, () => {
    // High-accuracy failed → try network/IP location
    document.getElementById('patient-sos-sublabel').textContent = 'Trying network location...';
    navigator.geolocation.getCurrentPosition(async (position) => {
      showToast('GPS', 'Using network-based location.', 'info', 4000);
      sendPatientSOSRequest(position.coords.latitude, position.coords.longitude);
    }, (err2) => {
      showToast('GPS Error', 'Could not get location: ' + err2.message + '. Try manual address.', 'danger');
      btn.disabled = false;
      document.getElementById('patient-sos-sublabel').textContent = 'TAP TO ACTIVATE SOS';
    }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 });
  }, { enableHighAccuracy: true, timeout: 8000 });
}

async function sendPatientSOSRequest(lat, lng) {
  const btn = document.getElementById('patient-call-btn');
  state.vehicleLat = lat; state.vehicleLng = lng;
  updatePatientSelfMarker(lat, lng);
  document.getElementById('patient-sos-sublabel').textContent = 'Contacting dispatch...';
  try {
    const result = await API.post('/api/sos-request', { lat, lng });
    if (result.error) {
      showToast('SOS Failed', result.error, 'danger');
      btn.disabled = false;
      document.getElementById('patient-sos-sublabel').textContent = 'TAP TO ACTIVATE SOS';
      return;
    }
    patientState.sosRequestId = result.sosRequest.id;
    document.getElementById('patient-sos-trigger-area').classList.add('hidden');
    document.getElementById('patient-status-card').classList.remove('hidden');
    document.getElementById('patient-req-status').textContent = 'Pending - waiting for driver';
    document.getElementById('patient-req-amb').textContent = result.sosRequest.assignedAmbulanceId;
    document.getElementById('patient-req-driver').textContent = result.sosRequest.assignedDriverName;
    document.getElementById('patient-req-eta').textContent = result.sosRequest.etaMinutes + ' min';
    document.getElementById('patient-req-dist').textContent = result.sosRequest.distanceKm + ' km';
    document.getElementById('patient-req-hospital').textContent = result.sosRequest.targetHospitalName || '--';
    document.querySelector('#patient-status-pill .status-dot').className = 'status-dot sos';
    document.getElementById('patient-status-text').textContent = 'SOS ACTIVE';
    showToast('SOS Sent!', 'Ambulance ' + result.sosRequest.assignedAmbulanceId + ' dispatched to ' + (result.sosRequest.targetHospitalName || 'nearest hospital'), 'danger', 10000);
    patientStartLocationStream(patientState.sosRequestId);
  } catch (err) {
    showToast('Error', 'Network error. Please try again.', 'danger');
    btn.disabled = false;
    document.getElementById('patient-sos-sublabel').textContent = 'TAP TO ACTIVATE SOS';
  }
}

function patientStartLocationStream(sosRequestId) {
  if (patientState.locationWatchId) navigator.geolocation.clearWatch(patientState.locationWatchId);
  patientState.locationWatchId = navigator.geolocation.watchPosition(async (pos) => {
    const lat = pos.coords.latitude; const lng = pos.coords.longitude;
    state.vehicleLat = lat; state.vehicleLng = lng;
    updatePatientSelfMarker(lat, lng);
    try { await API.post('/api/patient/location', { lat, lng, sosRequestId }); } catch (e) {}
  }, null, { enableHighAccuracy: true, maximumAge: 5000, timeout: 8000 });
}

function patientCancelSOS() {
  if (patientState.locationWatchId) { navigator.geolocation.clearWatch(patientState.locationWatchId); patientState.locationWatchId = null; }
  patientState.sosRequestId = null;
  document.getElementById('patient-sos-trigger-area').classList.remove('hidden');
  document.getElementById('patient-status-card').classList.add('hidden');
  const btn = document.getElementById('patient-call-btn');
  btn.disabled = false;
  document.getElementById('patient-sos-sublabel').textContent = 'TAP TO ACTIVATE SOS';
  document.querySelector('#patient-status-pill .status-dot').className = 'status-dot idle';
  document.getElementById('patient-status-text').textContent = 'READY';
  if (patientState.ambulanceMarkerOnMap) { patientState.ambulanceMarkerOnMap.remove(); patientState.ambulanceMarkerOnMap = null; }
  showToast('SOS Cancelled', 'Emergency request cancelled.', 'info');
}

function handlePatientSOSAccepted(data) {
  if (state.user.role !== 'patient') return;
  document.getElementById('patient-req-status').textContent = 'Accepted - Ambulance is on the way!';
  if (data.sosRequest) {
    document.getElementById('patient-req-eta').textContent = data.sosRequest.etaMinutes + ' min';
    document.getElementById('patient-req-dist').textContent = data.sosRequest.distanceKm + ' km';
  }
  showToast('Ambulance Confirmed!', data.message, 'success', 10000);
}

function handlePatientETAUpdate(data) {
  if (state.user.role !== 'patient') return;
  if (data.sosRequestId !== patientState.sosRequestId) return;

  document.getElementById('patient-req-eta').textContent = data.etaMinutes + ' min';
  document.getElementById('patient-req-dist').textContent = data.distanceKm + ' km';

  // Show/update ambulance marker on patient's map
  if (data.driverLat && data.driverLng && state.maps.patient) {
    const la = Number(data.driverLat);
    const ln = Number(data.driverLng);
    if (Number.isFinite(la) && Number.isFinite(ln)) {
      if (patientState.ambulanceMarkerOnMap) {
        patientState.ambulanceMarkerOnMap.setLatLng([la, ln]);
      } else {
        const icon = L.divIcon({
          html: '<div style="background:#ff3d3d;color:white;padding:6px 10px;border-radius:50px;font-size:13px;font-weight:700;box-shadow:0 0 16px rgba(255,61,61,0.7)">🚑 Ambulance</div>',
          className: '', iconAnchor: [52, 16]
        });
        patientState.ambulanceMarkerOnMap = L.marker([la, ln], { icon })
          .addTo(state.maps.patient)
          .bindPopup('🚑 Your assigned ambulance');
      }
    }
  }
}

function handleSOSRequestUpdated(data) {
  if (state.user.role === 'patient' && data.sosRequest.id === patientState.sosRequestId) {
    if (data.sosRequest.status === 'completed') {
      showToast('Arrived!', 'The ambulance has arrived. SOS completed.', 'success', 10000);
      patientCancelSOS();
    }
  }
}

function handleSOSReassigned(data) {
  if (state.user.role === 'patient' && data.sosRequest.id === patientState.sosRequestId) {
    document.getElementById('patient-req-amb').textContent = data.sosRequest.assignedAmbulanceId;
    document.getElementById('patient-req-driver').textContent = data.sosRequest.assignedDriverName;
    document.getElementById('patient-req-eta').textContent = data.sosRequest.etaMinutes + ' min';
    document.getElementById('patient-req-dist').textContent = data.sosRequest.distanceKm + ' km';
    document.getElementById('patient-req-hospital').textContent = data.sosRequest.targetHospitalName || '--';
    showToast('Reassigned', 'Ambulance ' + data.sosRequest.assignedAmbulanceId + ' is now dispatched to you.', 'info');
  }
}

function handleSOSNoDrivers(data) {
  if (state.user.role === 'patient') {
    document.getElementById('patient-req-status').textContent = 'Pending - No drivers available right now, please wait';
    document.getElementById('patient-req-amb').textContent = 'Searching...';
    document.getElementById('patient-req-driver').textContent = '--';
    document.getElementById('patient-req-eta').textContent = '--';
    showToast('Info', data.message || 'All drivers currently busy, finding the next available.', 'warning');
  }
}

// ══════════════════════════════════════════════════════════════
//  DRIVER - INCOMING PATIENT SOS HANDLER
// ══════════════════════════════════════════════════════════════

let driverPatientMarker = null;
let driverActiveSosRequestId = null;

function handleDriverSOSIncoming(data) {
  if (state.user.role !== 'driver') return;

  // Guard: ensure sosRequest exists in payload
  if (!data || !data.sosRequest) {
    console.warn('[Driver] sos:incoming received but sosRequest missing', data);
    return;
  }

  // Filter: only handle if this driver is the assigned one (for room broadcasts)
  if (data.targetDriverId && data.targetDriverId !== state.user.id) {
    console.log('[Driver] sos:incoming ignored — assigned to different driver', data.targetDriverId);
    return;
  }

  // Dedup: prevent showing the same card twice (direct emit + room broadcast)
  if (driverActiveSosRequestId === data.sosRequest.id) {
    console.log('[Driver] sos:incoming deduped — already showing this request');
    return;
  }

  console.log('[Driver] sos:incoming received! Patient:', data.sosRequest.patientName);
  driverActiveSosRequestId = data.sosRequest.id;
  showToast('New Patient SOS!', data.message || 'New SOS request received', 'danger', 12000);
  showDriverIncomingSOSCard(data.sosRequest);
}

function handlePatientLocationUpdate(data) {
  if (state.user.role !== 'driver') return;
  const la = Number(data.lat);
  const ln = Number(data.lng);
  if (!Number.isFinite(la) || !Number.isFinite(ln)) return;
  updateDriverPatientMarker(la, ln);
}

function showDriverIncomingSOSCard(sosRequest) {
  const patLat = Number(sosRequest.lat);
  const patLng = Number(sosRequest.lng);
  if (!Number.isFinite(patLat) || !Number.isFinite(patLng)) {
    console.error('[Driver] Invalid patient coordinates:', sosRequest.lat, sosRequest.lng, sosRequest);
    showToast('Data error', 'Invalid patient coordinates in this SOS request.', 'danger');
    return;
  }

  const old = document.getElementById('driver-patient-sos-card');
  if (old) old.remove();
  const card = document.createElement('div');
  card.id = 'driver-patient-sos-card';
  card.className = 'panel-card driver-incoming-patient-card';
  card.innerHTML =
    '<div class="card-header">' +
      '<span class="card-icon animate-pulse">SOS</span>' +
      '<h2>Patient SOS Request</h2>' +
      '<span class="sos-badge" style="background:#ff3d3d;font-size:10px;">EMERGENCY PICKUP</span>' +
    '</div>' +
    '<div class="sos-details">' +
      '<div class="sos-detail-item"><span class="sd-label">Patient</span><span class="sd-value">' + sosRequest.patientName + '</span></div>' +
      '<div class="sos-detail-item"><span class="sd-label">Phone</span><span class="sd-value">' + sosRequest.patientPhone + '</span></div>' +
      '<div class="sos-detail-item"><span class="sd-label">Target Hospital</span><span class="sd-value">' + (sosRequest.targetHospitalName || '--') + '</span></div>' +
      '<div class="sos-detail-item"><span class="sd-label">Distance</span><span class="sd-value">' + sosRequest.distanceKm + ' km away</span></div>' +
      '<div class="sos-detail-item eta-item"><span class="sd-label">Your ETA</span><span class="sd-value eta">' + sosRequest.etaMinutes + ' min</span></div>' +
    '</div>' +
    '<div style="display:flex;gap:10px;margin-top:16px;">' +
      '<button type="button" class="resolve-btn" style="flex:1;" data-action="accept-patient-sos">Accept and Navigate</button>' +
      '<button type="button" class="resolve-btn" style="background:#374151;flex:0.4;" data-action="decline-patient-sos">Decline</button>' +
    '</div>';
  const panel = document.querySelector('#driver-dashboard .control-panel');
  if (panel) panel.prepend(card);

  card.querySelector('[data-action="accept-patient-sos"]').addEventListener('click', () => {
    driverAcceptPatientSOS(sosRequest.id, patLat, patLng, sosRequest);
  });
  card.querySelector('[data-action="decline-patient-sos"]').addEventListener('click', () => {
    driverDeclinePatientSOS(sosRequest.id);
  });

  updateDriverPatientMarker(patLat, patLng);
}

async function driverDeclinePatientSOS(sosRequestId) {
  try {
    await API.post('/api/sos-request/' + sosRequestId + '/decline', {});
    var card = document.getElementById('driver-patient-sos-card');
    if (card) card.remove();
    if (driverPatientMarker) { driverPatientMarker.remove(); driverPatientMarker = null; }
    driverActiveSosRequestId = null;
    showToast('Declined', 'SOS request declined. Searching for another driver...', 'info');
  } catch (err) {
    showToast('Error', 'Failed to decline SOS', 'danger');
  }
}

// ─── Patient destination stored for live re-routing ───────────
let patientNavTarget = null; // { lat, lng, sosRequestId, hospital }
let patientNavPendingDriverGps = false;

async function driverAcceptPatientSOS(sosRequestId, patientLat, patientLng, sosRequest) {
  try {
    const result = await API.post('/api/sos-request/' + sosRequestId + '/accept', {});
    if (result.error) { showToast('Error', result.error, 'danger'); return; }

    var card = document.getElementById('driver-patient-sos-card');
    if (card) card.remove();

    // Extract hospital info from the SOS request
    const hospital = sosRequest ? {
      name: sosRequest.targetHospitalName || '--',
      lat: Number(sosRequest.targetHospitalLat),
      lng: Number(sosRequest.targetHospitalLng)
    } : null;

    patientNavTarget = { lat: patientLat, lng: patientLng, sosRequestId, hospital };
    placeDriverPatientMarker(patientLat, patientLng);

    // Show hospital destination marker on the map
    if (hospital && Number.isFinite(hospital.lat) && Number.isFinite(hospital.lng)) {
      placeDriverHospitalDestMarker(hospital);
    }

    const hasDriverGps = state.driverLat != null && state.driverLng != null &&
      Number.isFinite(state.driverLat) && Number.isFinite(state.driverLng);
    if (hasDriverGps) {
      patientNavPendingDriverGps = false;
      drawPatientNavRoute(state.driverLat, state.driverLng, patientLat, patientLng);
    } else {
      patientNavPendingDriverGps = true;
      if (state.maps.driver) {
        state.maps.driver.setView([patientLat, patientLng], 15);
      }
      showPatientNavPanel('—', '—', patientLat, patientLng);
      showToast('GPS', 'Centered on patient. Route appears when GPS is ready.', 'warning', 7000);
    }

    // Show mission card + pickup button (Phase 1)
    driverMissionPhase = 'pickup';
    showDriverMissionCard(hospital, sosRequest);
    showDriverPickupButton(sosRequestId);
    showToast('✅ SOS Accepted', 'Pick up patient → take to ' + (hospital ? hospital.name : 'hospital'), 'success', 8000);
  } catch (err) {
    showToast('Error', 'Failed to accept SOS request', 'danger');
  }
}

// ─── Hospital destination marker on driver map ────────────────
let driverHospitalDestMarker = null;

function placeDriverHospitalDestMarker(hospital) {
  if (!state.maps.driver) return;
  if (driverHospitalDestMarker) { driverHospitalDestMarker.remove(); driverHospitalDestMarker = null; }
  const icon = L.divIcon({
    html: '<div style="background:#10b981;color:white;padding:6px 12px;border-radius:50px;font-size:13px;font-weight:800;box-shadow:0 0 0 4px rgba(16,185,129,0.3), 0 4px 16px rgba(16,185,129,0.6);white-space:nowrap;">🏥 ' + hospital.name + '</div>',
    className: '', iconAnchor: [60, 16]
  });
  driverHospitalDestMarker = L.marker([hospital.lat, hospital.lng], { icon })
    .addTo(state.maps.driver)
    .bindPopup('<b>🏥 Target Hospital</b><br>' + hospital.name + '<br>Take patient here after pickup');
}

// ─── Mission card on driver panel ─────────────────────────────
function showDriverMissionCard(hospital, sosRequest) {
  const old = document.getElementById('driver-mission-card');
  if (old) old.remove();

  const hospName = hospital ? hospital.name : '--';
  const patientName = sosRequest ? sosRequest.patientName : '--';
  const patientPhone = sosRequest ? sosRequest.patientPhone : '--';

  const card = document.createElement('div');
  card.id = 'driver-mission-card';
  card.className = 'panel-card';
  card.innerHTML =
    '<div class="card-header">' +
      '<span class="card-icon">🏥</span>' +
      '<h2>Active Mission</h2>' +
      '<span class="sos-badge" style="background:#10b981;">LIVE</span>' +
    '</div>' +
    '<div class="sos-details">' +
      '<div class="sos-detail-item"><span class="sd-label">Patient</span><span class="sd-value">' + patientName + '</span></div>' +
      '<div class="sos-detail-item"><span class="sd-label">Phone</span><span class="sd-value">' + patientPhone + '</span></div>' +
      '<div class="sos-detail-item" style="border-left:3px solid #f97316;padding-left:12px;"><span class="sd-label">Step 1</span><span class="sd-value">📍 Pick up patient</span></div>' +
      '<div class="sos-detail-item" style="border-left:3px solid #10b981;padding-left:12px;"><span class="sd-label">Step 2</span><span class="sd-value">🏥 Take to ' + hospName + '</span></div>' +
    '</div>';

  // Insert after the waiting card
  const waitingCard = document.getElementById('driver-waiting-card');
  if (waitingCard) {
    waitingCard.classList.add('hidden');
    waitingCard.parentNode.insertBefore(card, waitingCard.nextSibling);
  } else {
    const panel = document.querySelector('#driver-dashboard .control-panel');
    if (panel) panel.prepend(card);
  }
}

// ─── Draw a dedicated orange route: driver → patient ──────────
function drawPatientNavRoute(fromLat, fromLng, toPatLat, toPatLng) {
  const map = state.maps.driver;
  if (!map) return;

  // Remove any existing patient navigation route
  if (state.routes.driverPatient) {
    map.removeLayer(state.routes.driverPatient);
    state.routes.driverPatient = null;
  }

  // 1. Show Haversine estimate IMMEDIATELY so panel never says 'Calculating'
  const estDist = clientHaversine(fromLat, fromLng, toPatLat, toPatLng).toFixed(1);
  const estEta  = Math.max(1, Math.round((estDist / 40) * 60));
  showPatientNavPanel(estDist, estEta, toPatLat, toPatLng);

  // 2. Dashed straight-line visible instantly
  const fallbackLine = L.polyline(
    [[fromLat, fromLng], [toPatLat, toPatLng]],
    { color: '#f97316', weight: 5, opacity: 0.9, dashArray: '12, 6' }
  ).addTo(map);
  state.routes.driverPatient = fallbackLine;

  // Fit map to show both positions
  map.fitBounds([[fromLat, fromLng], [toPatLat, toPatLng]], { padding: [70, 70] });

  // 3. Request real road route from OSRM (replaces dashed line when ready)
  const url = 'https://router.project-osrm.org/route/v1/driving/' +
    fromLng + ',' + fromLat + ';' + toPatLng + ',' + toPatLat +
    '?overview=full&geometries=geojson';
  fetch(url)
    .then(r => r.json())
    .then(data => {
      if (!data.routes || !data.routes[0]) return;
      if (state.routes.driverPatient) { map.removeLayer(state.routes.driverPatient); }
      const coords = data.routes[0].geometry.coordinates.map(c => [c[1], c[0]]);
      const realLine = L.polyline(coords, { color: '#f97316', weight: 7, opacity: 0.95 }).addTo(map);
      state.routes.driverPatient = realLine;
      map.fitBounds(realLine.getBounds(), { padding: [70, 70] });
      // Update panel with accurate values from OSRM
      const distKm  = (data.routes[0].distance / 1000).toFixed(1);
      const etaMins = Math.max(1, Math.round(data.routes[0].duration / 60));
      showPatientNavPanel(distKm, etaMins, toPatLat, toPatLng);
    })
    .catch(() => { /* keep straight-line + Haversine estimate already shown */ });
}

// ─── Haversine on client side (server already has one) ─────────
function clientHaversine(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLng = (lng2 - lng1) * Math.PI / 180;
  const a = Math.sin(dLat/2)**2 +
    Math.cos(lat1*Math.PI/180) * Math.cos(lat2*Math.PI/180) * Math.sin(dLng/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
}

// ─── Floating nav panel overlaid on the driver map ─────────────
function showPatientNavPanel(distKm, etaMins, patLat, patLng) {
  const existing = document.getElementById('patient-nav-panel');
  if (existing) existing.remove();

  const mapEl = document.getElementById('driver-map');
  if (!mapEl) return;

  const distText = distKm + ' km';
  const etaText  = '~' + etaMins + ' min';
  const hospInfo = patientNavTarget && patientNavTarget.hospital;
  const hospLine = hospInfo ? '<div style="font-size:11px;opacity:0.9;margin-top:2px;">🏥 → ' + hospInfo.name + '</div>' : '';

  const panel = document.createElement('div');
  panel.id = 'patient-nav-panel';
  panel.style.cssText = [
    'position:absolute', 'top:14px', 'left:50%', 'transform:translateX(-50%)',
    'background:linear-gradient(135deg,#ea580c,#dc2626)',
    'color:white', 'border-radius:14px', 'padding:12px 20px',
    'z-index:1001', 'display:flex', 'align-items:center', 'gap:16px',
    'box-shadow:0 6px 24px rgba(220,38,38,0.55)',
    'font-family:Inter,sans-serif', 'font-weight:600', 'white-space:nowrap',
    'pointer-events:auto'
  ].join(';');
  panel.innerHTML =
    '<span style="font-size:26px;">🧭</span>' +
    '<div style="line-height:1.3;">' +
      '<div style="font-size:11px;opacity:0.85;text-transform:uppercase;letter-spacing:1px;">Navigating to Patient</div>' +
      '<div style="font-size:20px;font-weight:800;">' + distText +
        ' <span style="font-size:14px;opacity:0.85;">' + etaText + '</span></div>' +
      hospLine +
    '</div>' +
    '<button onclick="clearPatientNav()" title="Close"' +
      ' style="background:rgba(255,255,255,0.25);border:none;color:white;' +
      'border-radius:8px;padding:6px 10px;cursor:pointer;font-size:15px;margin-left:8px;">✕</button>';

  mapEl.style.position = 'relative';
  mapEl.appendChild(panel);
}

// ─── Place (or move) the patient marker without moving the map ──
function placeDriverPatientMarker(lat, lng) {
  if (!state.maps.driver) return;
  if (driverPatientMarker) {
    driverPatientMarker.setLatLng([lat, lng]);
  } else {
    const icon = L.divIcon({
      html: `<div style="
        background:#dc2626; color:white;
        padding:7px 13px; border-radius:50px;
        font-size:13px; font-weight:800;
        box-shadow:0 0 0 4px rgba(220,38,38,0.3), 0 4px 16px rgba(220,38,38,0.6);
        white-space:nowrap;
      ">🚨 SOS Patient</div>`,
      className: '',
      iconAnchor: [52, 20]
    });
    driverPatientMarker = L.marker([lat, lng], { icon })
      .addTo(state.maps.driver)
      .bindPopup('<b>🚨 Patient Location</b><br>SOS Active — Navigate here');
    driverPatientMarker.openPopup();
  }
}

// Keep alias for backward compat (called from handlePatientLocationUpdate)
function updateDriverPatientMarker(lat, lng) {
  placeDriverPatientMarker(lat, lng);
  // Re-draw route if GPS is active
  if (patientNavTarget && state.driverLat && state.maps.driver) {
    patientNavTarget.lat = lat;
    patientNavTarget.lng = lng;
    drawPatientNavRoute(state.driverLat, state.driverLng, lat, lng);
  }
}

// ─── Clear navigation (called on X button or complete) ─────────
function clearPatientNav() {
  const panel = document.getElementById('patient-nav-panel');
  if (panel) panel.remove();
  if (state.routes.driverPatient && state.maps.driver) {
    state.maps.driver.removeLayer(state.routes.driverPatient);
    state.routes.driverPatient = null;
  }
  if (state.routes.driverHospital && state.maps.driver) {
    state.maps.driver.removeLayer(state.routes.driverHospital);
    state.routes.driverHospital = null;
  }
  if (driverHospitalDestMarker) { driverHospitalDestMarker.remove(); driverHospitalDestMarker = null; }
  const missionCard = document.getElementById('driver-mission-card');
  if (missionCard) missionCard.remove();
  const actionBtn = document.getElementById('driver-action-btn');
  if (actionBtn) actionBtn.remove();
  const waitingCard = document.getElementById('driver-waiting-card');
  if (waitingCard) waitingCard.classList.remove('hidden');
  driverMissionPhase = 'pickup';
  patientNavTarget = null;
  patientNavPendingDriverGps = false;
}

// Current mission phase: 'pickup' = driving to patient, 'drop' = driving to hospital
let driverMissionPhase = 'pickup';

function showDriverPickupButton(sosRequestId) {
  const old = document.getElementById('driver-action-btn');
  if (old) old.remove();
  const btn = document.createElement('button');
  btn.id = 'driver-action-btn';
  btn.className = 'resolve-btn';
  btn.style.cssText = 'margin-bottom:12px; background:linear-gradient(135deg,#ea580c,#dc2626);';
  btn.innerHTML = '🚑 Patient Picked Up — Navigate to Hospital';
  btn.onclick = () => driverPickedUpPatient(sosRequestId);
  const panel = document.querySelector('#driver-dashboard .control-panel');
  if (panel) panel.prepend(btn);
}

function driverPickedUpPatient(sosRequestId) {
  driverMissionPhase = 'drop';

  // Remove patient marker & patient route
  if (driverPatientMarker) { driverPatientMarker.remove(); driverPatientMarker = null; }
  if (state.routes.driverPatient && state.maps.driver) {
    state.maps.driver.removeLayer(state.routes.driverPatient);
    state.routes.driverPatient = null;
  }
  const navPanel = document.getElementById('patient-nav-panel');
  if (navPanel) navPanel.remove();

  // Start navigating to hospital
  const hosp = patientNavTarget && patientNavTarget.hospital;
  if (hosp && Number.isFinite(hosp.lat) && Number.isFinite(hosp.lng)) {
    const hasGps = state.driverLat != null && state.driverLng != null &&
      Number.isFinite(state.driverLat) && Number.isFinite(state.driverLng);
    if (hasGps) {
      drawHospitalNavRoute(state.driverLat, state.driverLng, hosp.lat, hosp.lng, hosp.name);
    } else {
      showHospitalNavPanel('—', '—', hosp.name);
      if (state.maps.driver) state.maps.driver.setView([hosp.lat, hosp.lng], 14);
    }
  }

  // Update the mission card to highlight step 2
  updateMissionCardPhase('drop');

  // Swap button to "Drop Complete"
  showDriverDropCompleteButton(sosRequestId);

  showToast('🏥 Navigating to Hospital', 'Patient picked up. Now driving to ' + (hosp ? hosp.name : 'hospital') + '.', 'info', 6000);
}

function showDriverDropCompleteButton(sosRequestId) {
  const old = document.getElementById('driver-action-btn');
  if (old) old.remove();
  const btn = document.createElement('button');
  btn.id = 'driver-action-btn';
  btn.className = 'resolve-btn';
  btn.style.cssText = 'margin-bottom:12px; background:linear-gradient(135deg,#16a34a,#15803d);';
  btn.innerHTML = '✅ Patient Dropped — Mark Complete';
  btn.onclick = () => driverDropComplete(sosRequestId);
  const panel = document.querySelector('#driver-dashboard .control-panel');
  if (panel) panel.prepend(btn);
}

async function driverDropComplete(sosRequestId) {
  try {
    await API.post('/api/sos-request/' + sosRequestId + '/complete', {});
    const btn = document.getElementById('driver-action-btn');
    if (btn) btn.remove();
    if (driverPatientMarker) { driverPatientMarker.remove(); driverPatientMarker = null; }
    if (state.routes.driverHospital && state.maps.driver) {
      state.maps.driver.removeLayer(state.routes.driverHospital);
      state.routes.driverHospital = null;
    }
    clearPatientNav();
    driverMissionPhase = 'pickup';
    driverActiveSosRequestId = null;
    patientNavPendingDriverGps = false;
    showToast('✅ Mission Complete!', 'Patient delivered to hospital. Ambulance is available again.', 'success');
  } catch (err) {
    showToast('Error', 'Failed to complete SOS', 'danger');
  }
}

// ─── Hospital navigation route (green) ────────────────────────
function drawHospitalNavRoute(fromLat, fromLng, toLat, toLng, hospName) {
  const map = state.maps.driver;
  if (!map) return;

  if (state.routes.driverHospital) { map.removeLayer(state.routes.driverHospital); state.routes.driverHospital = null; }

  const estDist = clientHaversine(fromLat, fromLng, toLat, toLng).toFixed(1);
  const estEta  = Math.max(1, Math.round((estDist / 40) * 60));
  showHospitalNavPanel(estDist, estEta, hospName);

  const fallbackLine = L.polyline(
    [[fromLat, fromLng], [toLat, toLng]],
    { color: '#10b981', weight: 5, opacity: 0.9, dashArray: '12, 6' }
  ).addTo(map);
  state.routes.driverHospital = fallbackLine;

  map.fitBounds([[fromLat, fromLng], [toLat, toLng]], { padding: [70, 70] });

  const url = 'https://router.project-osrm.org/route/v1/driving/' +
    fromLng + ',' + fromLat + ';' + toLng + ',' + toLat +
    '?overview=full&geometries=geojson';
  fetch(url)
    .then(r => r.json())
    .then(data => {
      if (!data.routes || !data.routes[0]) return;
      if (state.routes.driverHospital) { map.removeLayer(state.routes.driverHospital); }
      const coords = data.routes[0].geometry.coordinates.map(c => [c[1], c[0]]);
      const realLine = L.polyline(coords, { color: '#10b981', weight: 7, opacity: 0.95 }).addTo(map);
      state.routes.driverHospital = realLine;
      map.fitBounds(realLine.getBounds(), { padding: [70, 70] });
      const distKm  = (data.routes[0].distance / 1000).toFixed(1);
      const etaMins = Math.max(1, Math.round(data.routes[0].duration / 60));
      showHospitalNavPanel(distKm, etaMins, hospName);
    })
    .catch(() => {});
}

// ─── Green nav panel for hospital phase ───────────────────────
function showHospitalNavPanel(distKm, etaMins, hospName) {
  const existing = document.getElementById('patient-nav-panel');
  if (existing) existing.remove();

  const mapEl = document.getElementById('driver-map');
  if (!mapEl) return;

  const distText = distKm + ' km';
  const etaText  = '~' + etaMins + ' min';

  const panel = document.createElement('div');
  panel.id = 'patient-nav-panel';
  panel.style.cssText = [
    'position:absolute', 'top:14px', 'left:50%', 'transform:translateX(-50%)',
    'background:linear-gradient(135deg,#059669,#047857)',
    'color:white', 'border-radius:14px', 'padding:12px 20px',
    'z-index:1001', 'display:flex', 'align-items:center', 'gap:16px',
    'box-shadow:0 6px 24px rgba(5,150,105,0.55)',
    'font-family:Inter,sans-serif', 'font-weight:600', 'white-space:nowrap',
    'pointer-events:auto'
  ].join(';');
  panel.innerHTML =
    '<span style="font-size:26px;">🏥</span>' +
    '<div style="line-height:1.3;">' +
      '<div style="font-size:11px;opacity:0.85;text-transform:uppercase;letter-spacing:1px;">Navigating to Hospital</div>' +
      '<div style="font-size:20px;font-weight:800;">' + distText +
        ' <span style="font-size:14px;opacity:0.85;">' + etaText + '</span></div>' +
      '<div style="font-size:12px;opacity:0.9;margin-top:1px;">🏥 ' + (hospName || '--') + '</div>' +
    '</div>';

  mapEl.style.position = 'relative';
  mapEl.appendChild(panel);
}

// ─── Update mission card to highlight current step ────────────
function updateMissionCardPhase(phase) {
  const card = document.getElementById('driver-mission-card');
  if (!card) return;
  const steps = card.querySelectorAll('.sos-detail-item');
  steps.forEach(item => {
    const label = item.querySelector('.sd-label');
    if (!label) return;
    if (label.textContent === 'Step 1') {
      if (phase === 'drop') {
        item.style.borderLeftColor = '#6b7280';
        item.style.opacity = '0.5';
        item.querySelector('.sd-value').innerHTML = '✅ Patient picked up';
      }
    }
    if (label.textContent === 'Step 2') {
      if (phase === 'drop') {
        item.style.borderLeftColor = '#10b981';
        item.style.background = 'rgba(16,185,129,0.1)';
        item.style.borderRadius = '8px';
        item.style.padding = '8px 12px';
      }
    }
  });
}
