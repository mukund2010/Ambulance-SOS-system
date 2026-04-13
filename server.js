const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { loadDB, saveDB, initializeDB } = require('./db');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] }
});

const JWT_SECRET = 'ambulance_emergency_secret_2024';
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Initialize DB
initializeDB();

// ─── Startup cleanup: free stuck ambulances + expire stale patient SOS requests ─────────
(function cleanupStuckAmbulances() {
  const db = loadDB();
  let changed = false;

  // On every server restart, ALL pending/accepted patient SOS requests are stale
  // (no live drivers or patients are connected). Expire them so ambulances are freed.
  (db.sos_requests || []).forEach(req => {
    if (req.status === 'pending' || req.status === 'accepted') {
      console.log(`[Startup] Expiring stale SOS request: ${req.id}`);
      req.status = 'expired';
      req.resolvedAt = new Date().toISOString();
      changed = true;
    }
  });

  // Now free ALL busy ambulances (no live connections exist after restart)
  (db.ambulances || []).forEach(amb => {
    if (amb.status === 'busy') {
      console.log(`[Startup] Releasing stuck ambulance: ${amb.id}`);
      amb.status = 'idle';
      amb.currentSosRequestId = null;
      changed = true;
    }
    // Fix invalid GPS coordinates (near 0,0)
    if (Math.abs(amb.lat) < 1 || Math.abs(amb.lng) < 1) {
      console.log(`[Startup] Fixing invalid GPS for ${amb.id}`);
      amb.lat = 28.6139 + (Math.random() - 0.5) * 0.05;
      amb.lng = 77.2090 + (Math.random() - 0.5) * 0.05;
      changed = true;
    }
  });

  // Also resolve active SOS events (driver SOS from previous session)
  (db.sos_events || []).forEach(ev => {
    if (ev.status === 'active') {
      ev.status = 'resolved';
      ev.resolvedAt = new Date().toISOString();
      changed = true;
    }
  });

  if (changed) saveDB(db);
  console.log('[Startup] Cleanup done — ambulances reset to idle.');
})();

// ─── In-Memory State ──────────────────────────────────────────
const activeSockets = new Map();    // userId  -> socketId
const activeAmbulances = new Map(); // vehicleId -> { lat, lng, status, driverName, driverId, sosEventId, alertRadius }

// Vehicle proximity tracking
// socketId -> { userId, lat, lng, alertedBy: Set<vehicleId> }
const vehicleSocketLocations = new Map();

// Default alert radius in meters
const DEFAULT_ALERT_RADIUS = 500;

// ─── Traffic Junctions (Delhi NCR) ────────────────────────────
const trafficJunctions = [
  { id: 'j1',  name: 'ITO Junction',           lat: 28.6304, lng: 77.2407, state: 'red' },
  { id: 'j2',  name: 'Ashram Chowk',           lat: 28.5716, lng: 77.2589, state: 'red' },
  { id: 'j3',  name: 'Moolchand Flyover',      lat: 28.5685, lng: 77.2388, state: 'red' },
  { id: 'j4',  name: 'AIIMS Junction',         lat: 28.5672, lng: 77.2100, state: 'red' },
  { id: 'j5',  name: 'Dhaula Kuan',            lat: 28.5921, lng: 77.1668, state: 'red' },
  { id: 'j6',  name: 'Rajiv Chowk',            lat: 28.6328, lng: 77.2197, state: 'red' },
  { id: 'j7',  name: 'Kashmere Gate',          lat: 28.6673, lng: 77.2284, state: 'red' },
  { id: 'j8',  name: 'Nehru Place Junction',   lat: 28.5491, lng: 77.2533, state: 'red' },
  { id: 'j9',  name: 'Noida Sec-18 Junction',  lat: 28.5706, lng: 77.3219, state: 'red' },
  { id: 'j10', name: 'Pari Chowk',             lat: 28.4742, lng: 77.5030, state: 'red' },
  { id: 'j11', name: 'Knowledge Park Gate',    lat: 28.4726, lng: 77.4900, state: 'red' },
  { id: 'j12', name: 'Gaur Chowk',             lat: 28.4975, lng: 77.5243, state: 'red' },
  { id: 'j13', name: 'Fortis Crossing',        lat: 28.5700, lng: 77.3300, state: 'red' },
  { id: 'j14', name: 'Max Saket Junction',     lat: 28.5280, lng: 77.2185, state: 'red' },
  { id: 'j15', name: 'DND Toll Plaza',         lat: 28.5800, lng: 77.2900, state: 'red' },
];

// GET /api/junctions — return all junctions with current state
app.get('/api/junctions', authMiddleware, (req, res) => {
  res.json(trafficJunctions);
});

// POST /api/junctions/:id/override — set a junction signal
app.post('/api/junctions/:id/override', authMiddleware, (req, res) => {
  if (req.user.role !== 'traffic') return res.status(403).json({ error: 'Forbidden' });
  const junc = trafficJunctions.find(j => j.id === req.params.id);
  if (!junc) return res.status(404).json({ error: 'Junction not found' });
  const newState = req.body.state || 'green';
  junc.state = newState;
  io.emit('junction:update', { junctionId: junc.id, state: newState, name: junc.name });
  console.log(`[Traffic] Junction ${junc.name} overridden to ${newState} by ${req.user.name}`);
  res.json({ success: true, junction: junc });
});

// POST /api/junctions/clear-all — set all junctions green
app.post('/api/junctions/clear-all', authMiddleware, (req, res) => {
  if (req.user.role !== 'traffic') return res.status(403).json({ error: 'Forbidden' });
  trafficJunctions.forEach(j => { j.state = 'green'; });
  io.emit('junction:clear_all');
  console.log(`[Traffic] All junctions cleared GREEN by ${req.user.name}`);
  res.json({ success: true });
});

// ─── AUTH ROUTES ──────────────────────────────────────────────
app.post('/api/login', (req, res) => {
  const { username, password } = req.body;
  const db = loadDB();
  const user = db.users.find(u => u.username === username);
  if (!user) return res.status(401).json({ error: 'Invalid credentials' });
  if (!bcrypt.compareSync(password, user.password))
    return res.status(401).json({ error: 'Invalid credentials' });

  const token = jwt.sign(
    { id: user.id, role: user.role, name: user.name, vehicleId: user.vehicleId, hospitalId: user.hospitalId },
    JWT_SECRET,
    { expiresIn: '8h' }
  );

  const { password: _, ...safeUser } = user;
  res.json({ token, user: safeUser });
});

// ─── JWT Middleware ───────────────────────────────────────────
function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader) return res.status(401).json({ error: 'No token provided' });
  const token = authHeader.split(' ')[1];
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Invalid token' });
  }
}

// ─── DATA ROUTES ──────────────────────────────────────────────
app.get('/api/hospitals', authMiddleware, (req, res) => {
  const db = loadDB();
  res.json(db.hospitals);
});

app.get('/api/ambulances', authMiddleware, (req, res) => {
  const db = loadDB();
  const combined = db.ambulances.map(amb => {
    const live = activeAmbulances.get(amb.id);
    if (live) return { ...amb, ...live };
    return amb;
  });
  res.json(combined);
});

app.get('/api/sos-events', authMiddleware, (req, res) => {
  const db = loadDB();
  res.json(db.sos_events.slice().reverse());
});

app.get('/api/sos-events/active', authMiddleware, (req, res) => {
  const db = loadDB();
  const active = db.sos_events.filter(e => e.status === 'active');
  res.json(active);
});

app.get('/api/me', authMiddleware, (req, res) => {
  const db = loadDB();
  const user = db.users.find(u => u.id === req.user.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  const { password: _, ...safe } = user;
  res.json(safe);
});

// ─── SOS ROUTES ──────────────────────────────────────────────
app.post('/api/sos/trigger', authMiddleware, (req, res) => {
  if (req.user.role !== 'driver') return res.status(403).json({ error: 'Only drivers can trigger SOS' });

  const { lat, lng, vehicleId, alertRadius = DEFAULT_ALERT_RADIUS } = req.body;
  const db = loadDB();

  const nearestHospital = findNearestHospital(lat, lng, db.hospitals);
  const distanceKm = haversine(lat, lng, nearestHospital.lat, nearestHospital.lng);
  const etaMinutes = Math.round((distanceKm / 40) * 60);

  const sosEvent = {
    id: uuidv4(),
    vehicleId,
    driverId: req.user.id,
    driverName: req.user.name,
    status: 'active',
    lat, lng,
    alertRadius,
    targetHospitalId: nearestHospital.id,
    targetHospitalName: nearestHospital.name,
    targetHospitalLat: nearestHospital.lat,
    targetHospitalLng: nearestHospital.lng,
    distanceKm: distanceKm.toFixed(2),
    etaMinutes,
    triggeredAt: new Date().toISOString(),
    resolvedAt: null,
    route: []
  };

  db.sos_events.push(sosEvent);
  saveDB(db);

  activeAmbulances.set(vehicleId, {
    lat, lng, alertRadius,
    status: 'sos',
    driverName: req.user.name,
    driverId: req.user.id,
    sosEventId: sosEvent.id
  });

  // Broadcast SOS + initial radius info
  io.emit('sos:triggered', { sosEvent, nearestHospital, message: `🚨 EMERGENCY! Ambulance ${vehicleId} has activated SOS!` });
  io.emit('alert:hospital', { type: 'INCOMING_AMBULANCE', hospitalId: nearestHospital.id, sosEvent, message: `🏥 Incoming ambulance! ETA: ${etaMinutes} min from ${distanceKm.toFixed(1)} km away.` });
  io.emit('alert:traffic', { type: 'CLEAR_ROUTE', vehicleId, lat, lng, alertRadius, targetHospital: nearestHospital, message: `🚦 Clear route! Ambulance ${vehicleId} en route to ${nearestHospital.name}` });

  // Broadcast radius info to all dashboards
  io.emit('radius:update', { vehicleId, lat, lng, radius: alertRadius, sosEventId: sosEvent.id, active: true });

  // Run initial proximity check against all known vehicle positions
  checkVehiclesInRadius(vehicleId, lat, lng, alertRadius, sosEvent.id);

  res.json({ success: true, sosEvent, nearestHospital, etaMinutes });
});

// ─── PATIENT SOS REQUEST ──────────────────────────────────────
// POST /api/sos-request — patient calls for ambulance
app.post('/api/sos-request', authMiddleware, (req, res) => {
  const parsed = parseLatLng(req.body.lat, req.body.lng);
  if (!parsed) return res.status(400).json({ error: 'Valid latitude and longitude required' });
  const { lat, lng } = parsed;

  const db = loadDB();
  if (!db.sos_requests) db.sos_requests = [];

  // 1. Find the nearest HOSPITAL to the patient
  const nearestHospital = findNearestHospital(lat, lng, db.hospitals);
  if (!nearestHospital) return res.status(503).json({ error: 'No hospitals found in the system' });
  console.log(`[SOS-Request] Nearest hospital to patient: ${nearestHospital.name} (${haversine(lat, lng, nearestHospital.lat, nearestHospital.lng).toFixed(2)} km)`);

  // 2. Find the nearest IDLE ambulance (with live GPS) to that hospital
  const nearest = findNearestAmbulance(nearestHospital.lat, nearestHospital.lng, db.ambulances);
  if (!nearest) return res.status(503).json({ error: 'No ambulance drivers are online right now. Please try again shortly.' });

  // Use live GPS for distance from ambulance to patient
  const live = activeAmbulances.get(nearest.id);
  const ambLat = (live && live.lat) ? live.lat : nearest.lat;
  const ambLng = (live && live.lng) ? live.lng : nearest.lng;
  const distToPatient = haversine(lat, lng, ambLat, ambLng);

  // 3. Build SOS request record
  const sosRequest = {
    id: uuidv4(),
    patientId: req.user.id,
    patientName: req.user.name,
    patientPhone: req.user.phone || 'N/A',
    lat,
    lng,
    timestamp: new Date().toISOString(),
    status: 'pending',
    assignedAmbulanceId: nearest.id,
    assignedDriverId: nearest.driverId,
    assignedDriverName: nearest.driverName,
    targetHospitalId: nearestHospital.id,
    targetHospitalName: nearestHospital.name,
    targetHospitalLat: nearestHospital.lat,
    targetHospitalLng: nearestHospital.lng,
    distanceKm: distToPatient.toFixed(2),
    etaMinutes: Math.max(1, Math.round((distToPatient / 40) * 60)),
    resolvedAt: null
  };

  db.sos_requests.push(sosRequest);

  // 4. Mark ambulance as busy
  const amb = db.ambulances.find(a => a.id === nearest.id);
  if (amb) { amb.status = 'busy'; amb.currentSosRequestId = sosRequest.id; }

  const liveAmb = activeAmbulances.get(nearest.id) || {};
  liveAmb.status = 'busy';
  liveAmb.sosRequestId = sosRequest.id;
  activeAmbulances.set(nearest.id, liveAmb);

  saveDB(db);

  // 5. Notify assigned driver via Socket.io
  const driverSocketId = activeSockets.get(nearest.driverId);
  console.log(`[SOS-Request] Patient ${req.user.name} @ (${lat.toFixed(6)},${lng.toFixed(6)}) → hospital ${nearestHospital.name} → ambulance ${nearest.id}, driverId: ${nearest.driverId}`);
  
  const sosPayload = {
    sosRequest,
    targetDriverId: nearest.driverId,
    message: `EMERGENCY PICKUP: Patient ${sosRequest.patientName} needs help — ${sosRequest.distanceKm} km away. Target hospital: ${nearestHospital.name}`
  };

  if (driverSocketId) {
    io.to(driverSocketId).emit('sos:incoming', sosPayload);
  }

  io.to('role:driver').emit('sos:incoming', sosPayload);

  io.emit('sos:new_request', { sosRequest });

  // Notify the target hospital that an ambulance is incoming
  io.to(`hospital:${nearestHospital.id}`).emit('hospital:sos_incoming', {
    sosRequest,
    driverLat: (live && live.lat) || nearest.lat,
    driverLng: (live && live.lng) || nearest.lng
  });

  // Notify traffic control with full route info
  io.to('role:traffic').emit('traffic:sos_active', {
    sosRequest,
    driverLat: (live && live.lat) || nearest.lat,
    driverLng: (live && live.lng) || nearest.lng,
    junctions: trafficJunctions
  });

  res.json({ success: true, sosRequest });
});

// POST /api/sos-request/:id/decline — driver declines a patient SOS
app.post('/api/sos-request/:id/decline', authMiddleware, (req, res) => {
  if (req.user.role !== 'driver') return res.status(403).json({ error: 'Forbidden' });
  const db = loadDB();
  const request = (db.sos_requests || []).find(r => r.id === req.params.id);
  if (!request) return res.status(404).json({ error: 'SOS request not found' });
  
  // Free current ambulance
  const oldAmb = db.ambulances.find(a => a.id === request.assignedAmbulanceId);
  if (oldAmb) { oldAmb.status = 'idle'; oldAmb.currentSosRequestId = null; }
  const liveOldAmb = activeAmbulances.get(request.assignedAmbulanceId);
  if (liveOldAmb) { liveOldAmb.status = 'idle'; liveOldAmb.sosRequestId = null; activeAmbulances.set(request.assignedAmbulanceId, liveOldAmb); }
  
  if (!request.declinedBy) request.declinedBy = [];
  request.declinedBy.push(req.user.id);

  // Use the same target hospital that was picked for this SOS request.
  // Find next nearest ambulance to that hospital, excluding drivers who declined.
  const hospLat = request.targetHospitalLat || request.lat;
  const hospLng = request.targetHospitalLng || request.lng;

  const nearest = findNearestAmbulance(hospLat, hospLng, db.ambulances, request.declinedBy);

  if (nearest) {
    const live = activeAmbulances.get(nearest.id);
    const ambLat = (live && live.lat) ? live.lat : nearest.lat;
    const ambLng = (live && live.lng) ? live.lng : nearest.lng;
    const distToPatient = haversine(request.lat, request.lng, ambLat, ambLng);

    request.assignedAmbulanceId = nearest.id;
    request.assignedDriverId = nearest.driverId;
    request.assignedDriverName = nearest.driverName;
    request.distanceKm = distToPatient.toFixed(2);
    request.etaMinutes = Math.max(1, Math.round((distToPatient / 40) * 60));

    const amb = db.ambulances.find(a => a.id === nearest.id);
    if (amb) { amb.status = 'busy'; amb.currentSosRequestId = request.id; }
    const liveAmb = activeAmbulances.get(nearest.id) || {};
    liveAmb.status = 'busy'; liveAmb.sosRequestId = request.id;
    activeAmbulances.set(nearest.id, liveAmb);
    
    saveDB(db);

    const sosPayload = {
      sosRequest: request,
      targetDriverId: nearest.driverId,
      message: `EMERGENCY PICKUP REQUEST: Patient ${request.patientName} needs help — ${request.distanceKm} km away`
    };
    const driverSocketId = activeSockets.get(nearest.driverId);
    if (driverSocketId) {
      io.to(driverSocketId).emit('sos:incoming', sosPayload);
    }
    io.to('role:driver').emit('sos:incoming', sosPayload);

    // Notify patient
    const patientSocketId = activeSockets.get(request.patientId);
    if (patientSocketId) {
       io.to(patientSocketId).emit('sos:reassigned', { sosRequest: request });
    }
  } else {
    // Keep it pending but no one available right now
    request.assignedAmbulanceId = null;
    request.assignedDriverId = null;
    saveDB(db);
    const patientSocketId = activeSockets.get(request.patientId);
    if (patientSocketId) {
       io.to(patientSocketId).emit('sos:no_drivers', { message: 'All drivers busy. Please wait.' });
    }
  }

  res.json({ success: true });
});

// GET /api/sos-request — list all patient SOS requests
app.get('/api/sos-request', authMiddleware, (req, res) => {
  const db = loadDB();
  res.json((db.sos_requests || []).slice().reverse());
});

// GET /api/sos-request/my-pending — driver polls for missed SOS requests on login
app.get("/api/sos-request/my-pending", authMiddleware, (req, res) => {
  if (req.user.role !== "driver") return res.status(403).json({ error: "Forbidden" });
  const db = loadDB();
  const pending = (db.sos_requests || []).filter(
    r => r.assignedDriverId === req.user.id && r.status === "pending"
  );
  console.log("[Driver] " + req.user.name + " polling pending SOS: " + pending.length + " found");
  res.json(pending);
});

// POST /api/sos-request/:id/accept — driver accepts a patient SOS
app.post('/api/sos-request/:id/accept', authMiddleware, (req, res) => {
  if (req.user.role !== 'driver') return res.status(403).json({ error: 'Forbidden' });
  const db = loadDB();
  const request = (db.sos_requests || []).find(r => r.id === req.params.id);
  if (!request) return res.status(404).json({ error: 'SOS request not found' });

  request.status = 'accepted';

  // Recalculate distance/ETA using driver's LIVE GPS (not stale DB seed)
  const live = activeAmbulances.get(request.assignedAmbulanceId);
  if (live && live.lat && live.lng) {
    const dist = haversine(request.lat, request.lng, live.lat, live.lng);
    request.distanceKm = dist.toFixed(2);
    request.etaMinutes = Math.max(1, Math.round((dist / 40) * 60));
    console.log(`[SOS-Accept] Recalculated with live GPS: ${request.distanceKm} km, ETA ${request.etaMinutes} min`);
  }

  // Track this SOS request on the ambulance so location updates push ETA to patient
  if (live) { live.patientSosRequestId = request.id; activeAmbulances.set(request.assignedAmbulanceId, live); }

  saveDB(db);

  const patientSocketId = activeSockets.get(request.patientId);
  if (patientSocketId) {
    io.to(patientSocketId).emit('sos:accepted', {
      sosRequest: request,
      message: `✅ Ambulance ${request.assignedAmbulanceId} is on the way! ETA: ~${request.etaMinutes} min`
    });
  }
  io.emit('sos:request_updated', { sosRequest: request });

  // Notify the target hospital that ambulance is confirmed incoming
  if (request.targetHospitalId) {
    io.to(`hospital:${request.targetHospitalId}`).emit('hospital:sos_accepted', {
      sosRequest: request,
      driverLat: (live && live.lat) || null,
      driverLng: (live && live.lng) || null
    });
  }

  res.json({ success: true, sosRequest: request });
});

// POST /api/sos-request/:id/complete — driver marks patient SOS as complete
app.post('/api/sos-request/:id/complete', authMiddleware, (req, res) => {
  if (req.user.role !== 'driver') return res.status(403).json({ error: 'Forbidden' });
  const db = loadDB();
  const request = (db.sos_requests || []).find(r => r.id === req.params.id);
  if (!request) return res.status(404).json({ error: 'SOS request not found' });

  request.status = 'completed';
  request.resolvedAt = new Date().toISOString();

  // Free the ambulance
  const amb = db.ambulances.find(a => a.id === request.assignedAmbulanceId);
  if (amb) { amb.status = 'idle'; amb.currentSosRequestId = null; }

  const liveAmb = activeAmbulances.get(request.assignedAmbulanceId) || {};
  liveAmb.status = 'idle'; liveAmb.sosRequestId = null; liveAmb.patientSosRequestId = null;
  activeAmbulances.set(request.assignedAmbulanceId, liveAmb);

  saveDB(db);
  io.emit('sos:request_updated', { sosRequest: request });

  // Notify target hospital that the SOS mission is complete
  if (request.targetHospitalId) {
    io.to(`hospital:${request.targetHospitalId}`).emit('hospital:sos_completed', {
      sosRequestId: request.id,
      vehicleId: request.assignedAmbulanceId
    });
  }

  // Notify traffic control to clear
  io.to('role:traffic').emit('traffic:sos_completed', {
    sosRequestId: request.id,
    vehicleId: request.assignedAmbulanceId
  });

  res.json({ success: true });
});

app.post('/api/sos/resolve/:eventId', authMiddleware, (req, res) => {
  const db = loadDB();
  const event = db.sos_events.find(e => e.id === req.params.eventId);
  if (!event) return res.status(404).json({ error: 'SOS event not found' });

  event.status = 'resolved';
  event.resolvedAt = new Date().toISOString();
  saveDB(db);

  const amb = activeAmbulances.get(event.vehicleId);
  if (amb) {
    amb.status = 'idle';
    amb.sosEventId = null;
    amb.alertRadius = DEFAULT_ALERT_RADIUS;
    activeAmbulances.set(event.vehicleId, amb);
  }

  // Clear all radius alerts for this SOS event
  clearRadiusAlerts(event.vehicleId, event.id);

  io.emit('sos:resolved', { eventId: event.id, vehicleId: event.vehicleId });
  io.emit('radius:update', { vehicleId: event.vehicleId, sosEventId: event.id, active: false });

  res.json({ success: true });
});

// ─── SET ALERT RADIUS (called by driver to change radius size) ─
app.post('/api/sos/radius', authMiddleware, (req, res) => {
  if (req.user.role !== 'driver') return res.status(403).json({ error: 'Forbidden' });
  const { vehicleId, radius } = req.body;
  const clampedRadius = Math.min(Math.max(radius, 200), 5000); // 200m–5km

  const amb = activeAmbulances.get(vehicleId);
  if (amb) {
    amb.alertRadius = clampedRadius;
    activeAmbulances.set(vehicleId, amb);

    // Update DB too
    const db = loadDB();
    if (amb.sosEventId) {
      const ev = db.sos_events.find(e => e.id === amb.sosEventId);
      if (ev) { ev.alertRadius = clampedRadius; saveDB(db); }
    }

    io.emit('radius:update', { vehicleId, lat: amb.lat, lng: amb.lng, radius: clampedRadius, sosEventId: amb.sosEventId, active: true });

    if (amb.lat) checkVehiclesInRadius(vehicleId, amb.lat, amb.lng, clampedRadius, amb.sosEventId);
  }
  res.json({ success: true, radius: clampedRadius });
});

// ─── SET SOS ROUTE (called by driver when OSRM route is found) ─
app.post('/api/sos/route', authMiddleware, (req, res) => {
  if (req.user.role !== 'driver') return res.status(403).json({ error: 'Forbidden' });
  const { vehicleId, route } = req.body;
  const amb = activeAmbulances.get(vehicleId);
  if (amb) {
    amb.route = route;
    activeAmbulances.set(vehicleId, amb);
    if (amb.lat && amb.lng) {
      checkVehiclesInRadius(vehicleId, amb.lat, amb.lng, amb.alertRadius || DEFAULT_ALERT_RADIUS, amb.sosEventId);
    }
  }
  res.json({ success: true });
});

// ─── LOCATION UPDATE ─────────────────────────────────────────
app.post('/api/location/update', authMiddleware, (req, res) => {
  const { vehicleId, heading } = req.body;
  const parsed = parseLatLng(req.body.lat, req.body.lng);
  if (!parsed) return res.status(400).json({ error: 'Valid latitude and longitude required' });
  const { lat, lng } = parsed;
  if (req.user.role !== 'driver') return res.status(403).json({ error: 'Only drivers can update location' });

  const db = loadDB();
  const amb = db.ambulances.find(a => a.id === vehicleId);
  if (amb) {
    amb.lat = lat;
    amb.lng = lng;
    amb.lastUpdate = new Date().toISOString();
    saveDB(db);
  }

  const liveData = activeAmbulances.get(vehicleId) || { status: 'idle', alertRadius: DEFAULT_ALERT_RADIUS };
  liveData.lat = lat;
  liveData.lng = lng;
  if (heading !== undefined) liveData.heading = heading;
  activeAmbulances.set(vehicleId, liveData);

  let etaUpdate = null;
  if (liveData.sosEventId) {
    const event = db.sos_events.find(e => e.id === liveData.sosEventId);
    if (event && event.status === 'active') {
      const distKm = haversine(lat, lng, event.targetHospitalLat, event.targetHospitalLng);
      const eta = Math.max(1, Math.round((distKm / 40) * 60));
      event.lat = lat;
      event.lng = lng;
      event.distanceKm = distKm.toFixed(2);
      event.etaMinutes = eta;
      saveDB(db);
      etaUpdate = { distanceKm: distKm.toFixed(2), etaMinutes: eta };
    }

    // ── Radius: update circle position on all dashboards ──────
    const alertRadius = liveData.alertRadius || DEFAULT_ALERT_RADIUS;
    io.emit('radius:update', {
      vehicleId, lat, lng,
      heading: liveData.heading || 0,
      radius: alertRadius,
      sosEventId: liveData.sosEventId,
      active: true
    });

    // ── Proximity check for all registered vehicle users ──────
    checkVehiclesInRadius(vehicleId, lat, lng, alertRadius, liveData.sosEventId, liveData.heading || 0);
  }

  // ── Live ETA updates for patient SOS requests ──────────────
  if (liveData.sosRequestId || liveData.patientSosRequestId) {
    const reqId = liveData.patientSosRequestId || liveData.sosRequestId;
    const sosReq = (db.sos_requests || []).find(r => r.id === reqId);
    if (sosReq && sosReq.status !== 'completed') {
      const distKm = haversine(lat, lng, sosReq.lat, sosReq.lng);
      const eta = Math.max(1, Math.round((distKm / 40) * 60));
      sosReq.distanceKm = distKm.toFixed(2);
      sosReq.etaMinutes = eta;
      saveDB(db);

      const patientSocketId = activeSockets.get(sosReq.patientId);
      if (patientSocketId) {
        io.to(patientSocketId).emit('sos:eta_update', {
          sosRequestId: reqId,
          distanceKm: distKm.toFixed(2),
          etaMinutes: eta,
          driverLat: lat,
          driverLng: lng
        });
      }

      // Forward live driver location to the target hospital
      if (sosReq.targetHospitalId) {
        const distToHosp = haversine(lat, lng, sosReq.targetHospitalLat, sosReq.targetHospitalLng);
        const etaToHosp = Math.max(1, Math.round((distToHosp / 40) * 60));
        io.to(`hospital:${sosReq.targetHospitalId}`).emit('hospital:driver_location', {
          sosRequestId: reqId,
          vehicleId,
          driverName: sosReq.assignedDriverName,
          driverLat: lat,
          driverLng: lng,
          patientLat: sosReq.lat,
          patientLng: sosReq.lng,
          distToPatientKm: distKm.toFixed(2),
          etaToPatientMin: eta,
          distToHospitalKm: distToHosp.toFixed(2),
          etaToHospitalMin: etaToHosp
        });

        // Forward to traffic control
        io.to('role:traffic').emit('traffic:driver_location', {
          sosRequestId: reqId,
          vehicleId,
          driverLat: lat,
          driverLng: lng,
          patientLat: sosReq.lat,
          patientLng: sosReq.lng,
          hospitalLat: sosReq.targetHospitalLat,
          hospitalLng: sosReq.targetHospitalLng,
          hospitalName: sosReq.targetHospitalName,
          distToPatientKm: distKm.toFixed(2),
          distToHospitalKm: distToHosp.toFixed(2),
          etaToHospitalMin: etaToHosp
        });
      }
    }
  }

  io.emit('location:update', { vehicleId, lat, lng, heading: liveData.heading || 0, status: liveData.status, etaUpdate, sosEventId: liveData.sosEventId });

  res.json({ success: true, etaUpdate });
});

// ─── PATIENT LIVE LOCATION STREAM ────────────────────────────
// POST /api/patient/location — patient streams GPS to assigned driver
app.post('/api/patient/location', authMiddleware, (req, res) => {
  const { sosRequestId } = req.body;
  const parsed = parseLatLng(req.body.lat, req.body.lng);
  if (!parsed) return res.status(400).json({ error: 'Missing or invalid location' });
  const { lat, lng } = parsed;

  const db = loadDB();
  const sosReq = (db.sos_requests || []).find(r => r.id === sosRequestId);
  if (sosReq && sosReq.status !== 'completed') {
    const driverSocketId = activeSockets.get(sosReq.assignedDriverId);
    if (driverSocketId) {
      io.to(driverSocketId).emit('patient:location', { sosRequestId, lat, lng });
    }
  }
  res.json({ success: true });
});

// ─── RADIUS PROXIMITY ENGINE ─────────────────────────────────
function checkVehiclesInRadius(vehicleId, ambLat, ambLng, radiusMeters, sosEventId, heading = 0) {
  const amb = activeAmbulances.get(vehicleId);
  const route = amb ? amb.route : null;
  const ROUTE_TOLERANCE_METERS = 200; // Limit alerts to vehicles near the route

  for (const [socketId, veh] of vehicleSocketLocations.entries()) {
    if (!veh.lat || !veh.lng) continue;

    const distFromAmbulance = haversine(ambLat, ambLng, veh.lat, veh.lng) * 1000;
    const distFromRoute = distanceToRoute(veh.lat, veh.lng, route);

    // Check if vehicle is in front of ambulance (±20 degrees)
    const vehBearing = bearing(ambLat, ambLng, veh.lat, veh.lng);
    let angleDiff = Math.abs(vehBearing - heading);
    if (angleDiff > 180) angleDiff = 360 - angleDiff;
    const isInFront = angleDiff <= 20;

    const alreadyAlerted = veh.alertedBy.has(vehicleId);
    const isOnRoute = (!route || route.length === 0) ? true : (distFromRoute <= ROUTE_TOLERANCE_METERS);

    // Alert if within radius, on route, AND in front
    const shouldAlert = (distFromAmbulance <= radiusMeters) && isOnRoute && isInFront;

    if (shouldAlert && !alreadyAlerted) {
      veh.alertedBy.add(vehicleId);
      io.to(socketId).emit('radius:enter', {
        vehicleId,
        sosEventId,
        distanceMeters: Math.round(distFromAmbulance),
        message: `🚨 Ambulance ${vehicleId} is approaching on your route! Please pull over immediately.`
      });
      console.log(`[Radius] ENTER: socket ${socketId} entered ${vehicleId} radius/route (${Math.round(distFromAmbulance)}m away, ${Math.round(distFromRoute)}m from route)`);

    } else if ((!shouldAlert || distFromAmbulance > radiusMeters * 1.3) && alreadyAlerted) {
      veh.alertedBy.delete(vehicleId);
      io.to(socketId).emit('radius:exit', { vehicleId, sosEventId });
      console.log(`[Radius] EXIT: socket ${socketId} exited ${vehicleId} radius/route`);
    }
  }
}

function clearRadiusAlerts(vehicleId, sosEventId) {
  for (const [socketId, veh] of vehicleSocketLocations.entries()) {
    if (veh.alertedBy.has(vehicleId)) {
      veh.alertedBy.delete(vehicleId);
      io.to(socketId).emit('radius:exit', { vehicleId, sosEventId });
    }
  }
}

// ─── SOCKET.IO ────────────────────────────────────────────────
io.on('connection', (socket) => {
  console.log('[Socket] Client connected:', socket.id);

  socket.on('register', (data) => {
    const { userId, role, hospitalId } = data;
    activeSockets.set(userId, socket.id);
    socket.join(`role:${role}`);
    if (role === 'hospital' && hospitalId) {
      socket.join(`hospital:${hospitalId}`);
      console.log(`[Socket] User ${userId} (${role}) registered → hospital room hospital:${hospitalId}`);
    } else {
      console.log(`[Socket] User ${userId} (${role}) registered`);
    }

    // If vehicle user, initialize tracking entry
    if (role === 'vehicle') {
      vehicleSocketLocations.set(socket.id, { userId, lat: null, lng: null, alertedBy: new Set() });
    }

    // Send current active SOS events + radius info on connect
    const db = loadDB();
    const activeEvents = db.sos_events.filter(e => e.status === 'active');
    if (activeEvents.length > 0) {
      socket.emit('sos:current', activeEvents);
      // Replay radius:update for each active event
      for (const ev of activeEvents) {
        const live = activeAmbulances.get(ev.vehicleId);
        const r = (live && live.alertRadius) ? live.alertRadius : (ev.alertRadius || DEFAULT_ALERT_RADIUS);
        socket.emit('radius:update', {
          vehicleId: ev.vehicleId,
          lat: ev.lat, lng: ev.lng,
          radius: r,
          sosEventId: ev.id,
          active: true
        });
      }
    }

    // Send current ambulance positions
    const ambulances = db.ambulances.map(a => {
      const live = activeAmbulances.get(a.id);
      return live ? { ...a, ...live } : a;
    });
    socket.emit('ambulances:positions', ambulances);
  });

  // Vehicle users report their GPS location for proximity detection
  socket.on('vehicle:location', (data) => {
    const { lat, lng, userId } = data;
    const existing = vehicleSocketLocations.get(socket.id);
    if (existing) {
      existing.lat = lat;
      existing.lng = lng;
      existing.userId = userId;
      vehicleSocketLocations.set(socket.id, existing);
    } else {
      vehicleSocketLocations.set(socket.id, { userId, lat, lng, alertedBy: new Set() });
    }

    // Immediately check all active SOS ambulances for proximity
    for (const [vehicleId, amb] of activeAmbulances.entries()) {
      if (amb.status === 'sos' && amb.lat && amb.lng) {
        const r = amb.alertRadius || DEFAULT_ALERT_RADIUS;
        checkVehiclesInRadius(vehicleId, amb.lat, amb.lng, r, amb.sosEventId);
      }
    }
  });

  socket.on('disconnect', () => {
    for (const [userId, sid] of activeSockets.entries()) {
      if (sid === socket.id) { activeSockets.delete(userId); break; }
    }
    vehicleSocketLocations.delete(socket.id);
    console.log('[Socket] Client disconnected:', socket.id);
  });
});

// ─── UTILS ────────────────────────────────────────────────────
function haversine(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const dLat = deg2rad(lat2 - lat1);
  const dLng = deg2rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(deg2rad(lat1)) * Math.cos(deg2rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function bearing(lat1, lng1, lat2, lng2) {
  const dLng = deg2rad(lng2 - lng1);
  const l1 = deg2rad(lat1);
  const l2 = deg2rad(lat2);
  const y = Math.sin(dLng) * Math.cos(l2);
  const x = Math.cos(l1) * Math.sin(l2) - Math.sin(l1) * Math.cos(l2) * Math.cos(dLng);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

function distanceToRoute(lat, lng, routeCoords) {
  if (!routeCoords || routeCoords.length === 0) return 0;
  let minDist = Infinity;
  for (const c of routeCoords) {
    // c is [lat, lng]
    const d = haversine(lat, lng, c[0], c[1]);
    if (d < minDist) minDist = d;
  }
  return minDist * 1000;
}

function deg2rad(deg) { return deg * (Math.PI / 180); }

/** Normalize JSON body coords (strings OK); reject NaN / out-of-range / null island. */
function parseLatLng(lat, lng) {
  const la = Number(lat);
  const ln = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(ln)) return null;
  if (Math.abs(la) > 90 || Math.abs(ln) > 180) return null;
  if (Math.abs(la) < 1e-6 && Math.abs(ln) < 1e-6) return null;
  return { lat: la, lng: ln };
}

function findNearestHospital(lat, lng, hospitals) {
  let nearest = null, minDist = Infinity;
  for (const h of hospitals) {
    const d = haversine(lat, lng, h.lat, h.lng);
    if (d < minDist) { minDist = d; nearest = h; }
  }
  return nearest;
}

// Returns the nearest IDLE ambulance that has LIVE GPS (driver must be online).
// `anchorLat/anchorLng` is the point to measure distance from (hospital).
// Only considers ambulances whose driver has sent at least one real GPS update.
function findNearestAmbulance(anchorLat, anchorLng, ambulances, excludeDriverIds = []) {
  let nearest = null, minDist = Infinity;

  for (const amb of ambulances) {
    if (excludeDriverIds.includes(amb.driverId)) continue;

    const live = activeAmbulances.get(amb.id);

    // Only dispatch ambulances with live GPS — driver must be online
    if (!live || !live.lat || !live.lng) {
      console.log(`[findNearestAmbulance] Skipping ${amb.id} — driver not online (no live GPS)`);
      continue;
    }

    const ambLat = live.lat;
    const ambLng = live.lng;

    const effectiveStatus = live.status || amb.status;
    if (effectiveStatus !== 'idle') continue;

    if (Math.abs(ambLat) < 1 && Math.abs(ambLng) < 1) {
      console.log(`[findNearestAmbulance] Skipping ${amb.id} — invalid coords`);
      continue;
    }

    const d = haversine(anchorLat, anchorLng, ambLat, ambLng);
    console.log(`[findNearestAmbulance] ${amb.id}: ${d.toFixed(2)} km from anchor (live GPS), status: ${effectiveStatus}`);

    if (d < minDist) { minDist = d; nearest = amb; }
  }

  if (!nearest) console.log('[findNearestAmbulance] No idle ambulance with live GPS found');
  else console.log(`[findNearestAmbulance] Selected: ${nearest.id} (${minDist.toFixed(2)} km from anchor)`);
  return nearest;
}

// ─── SERVE SPA ────────────────────────────────────────────────
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

server.listen(PORT, () => {
  console.log(`\n🚑 Smart Ambulance Emergency Response System`);
  console.log(`   Server running at http://localhost:${PORT}`);
  console.log(`   Press Ctrl+C to stop\n`);
  console.log('   Demo Credentials:');
  console.log('   Driver:   driver1 / driver123');
  console.log('   Traffic:  traffic1 / traffic123');
  console.log('   Hospital: hospital1 / hospital123');
  console.log('   Vehicle:  vehicle1 / vehicle123\n');
});
