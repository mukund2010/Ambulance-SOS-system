
// ═════════════════════════════════════════════════════════════
//  ALERT RADIUS SYSTEM
// ═════════════════════════════════════════════════════════════

// Create or move a radius circle on a given map
function createOrUpdateRadiusCircle(mapKey, lat, lng, radiusMeters) {
  const map = state.maps[mapKey];
  if (!map) return;
  if (state.radiusCircles[mapKey]) {
    state.radiusCircles[mapKey].setLatLng([lat, lng]);
    state.radiusCircles[mapKey].setRadius(radiusMeters);
  } else {
    state.radiusCircles[mapKey] = L.circle([lat, lng], {
      radius: radiusMeters,
      color: '#ff3d3d', fillColor: '#ff3d3d',
      fillOpacity: 0.07, weight: 2,
      dashArray: '10, 6',
      className: 'alert-radius-circle'
    }).addTo(map);
    state.radiusCircles[mapKey + '_inner'] = L.circle([lat, lng], {
      radius: radiusMeters * 0.6,
      color: '#ff6b6b', fillColor: '#ff3d3d',
      fillOpacity: 0.03, weight: 1,
      dashArray: '4, 8',
      className: 'alert-radius-circle'
    }).addTo(map);
  }
  if (state.radiusCircles[mapKey + '_inner']) {
    state.radiusCircles[mapKey + '_inner'].setLatLng([lat, lng]);
    state.radiusCircles[mapKey + '_inner'].setRadius(radiusMeters * 0.6);
  }
}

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

// Handle radius:update from server — draw/move circle on all role maps
function handleRadiusUpdate(data) {
  const { vehicleId, lat, lng, radius, active } = data;
  if (!active) {
    ['driver', 'traffic', 'hospital', 'vehicle'].forEach(removeRadiusCircle);
    return;
  }
  if (!lat || !lng || !state.user) return;
  const role = state.user.role;
  if (role === 'traffic')  createOrUpdateRadiusCircle('traffic',  lat, lng, radius);
  if (role === 'hospital') createOrUpdateRadiusCircle('hospital', lat, lng, radius);
  if (role === 'vehicle')  createOrUpdateRadiusCircle('vehicle',  lat, lng, radius);
  if (role === 'driver' && state.activeSosEvent) {
    createOrUpdateRadiusCircle('driver', lat, lng, radius);
    state.radiusUpdateCount++;
    const el = document.getElementById('driver-radius-updates');
    if (el) el.textContent = state.radiusUpdateCount;
  }
}

// Vehicle entered radius
function handleRadiusEnter(data) {
  const { vehicleId, distanceMeters, message } = data;
  const dist = distanceMeters >= 1000
    ? (distanceMeters / 1000).toFixed(1) + ' km'
    : distanceMeters + ' m';
  const distEl = document.getElementById('vehicle-amb-distance');
  if (distEl) distEl.textContent = dist;
  const card = document.getElementById('vehicle-emergency-card');
  if (card) card.classList.remove('hidden');
  const ambEl = document.getElementById('vehicle-alert-ambid');
  if (ambEl) ambEl.textContent = vehicleId;
  const dot = document.querySelector('#vehicle-status-pill .status-dot');
  if (dot) dot.className = 'status-dot sos';
  const txt = document.getElementById('vehicle-status-text');
  if (txt) txt.textContent = 'ALERT ZONE';

  // Proximity toast
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = 'toast danger radius-alert';
  toast.innerHTML = '<span class="toast-icon">🚨</span><div class="toast-body"><div class="toast-title">AMBULANCE PROXIMITY ALERT!</div><div class="toast-msg">' + message + '</div></div>';
  container.appendChild(toast);
  setTimeout(() => { toast.classList.add('fade-out'); setTimeout(() => toast.remove(), 300); }, 12000);

  // Browser notification
  if ('Notification' in window && Notification.permission === 'granted') {
    new Notification('🚨 Ambulance Approaching!', { body: message });
  }
  state.vehicleAlertHistory.unshift({ time: new Date().toLocaleTimeString(), vehicleId, distanceMeters, type: 'RADIUS_ENTER' });
  updateVehicleAlertHistory();
}

// Vehicle left radius
function handleRadiusExit(data) {
  const { vehicleId } = data;
  const dot = document.querySelector('#vehicle-status-pill .status-dot');
  if (dot) dot.className = 'status-dot idle';
  const txt = document.getElementById('vehicle-status-text');
  if (txt) txt.textContent = 'MONITORING';
  const distEl = document.getElementById('vehicle-amb-distance');
  if (distEl) distEl.textContent = 'out of range';
  showToast('All Clear', 'Ambulance ' + vehicleId + ' has left your alert zone.', 'success', 5000);
  state.vehicleAlertHistory.unshift({ time: new Date().toLocaleTimeString(), vehicleId, type: 'RADIUS_EXIT' });
  updateVehicleAlertHistory();
}

function updateVehicleAlertHistory() {
  const list = document.getElementById('vehicle-alert-history');
  if (!list) return;
  if (!state.vehicleAlertHistory.length) {
    list.innerHTML = '<div class="empty-state"><span>🔔</span><p>No alerts received</p></div>';
    return;
  }
  list.innerHTML = state.vehicleAlertHistory.slice(0, 10).map(a => {
    const dist = a.distanceMeters ? (a.distanceMeters >= 1000 ? (a.distanceMeters/1000).toFixed(1)+'km' : a.distanceMeters+'m') + ' away' : '';
    return '<div class="history-item"><span class="ei-icon">' + (a.type === 'RADIUS_ENTER' ? '🚨' : '✅') + '</span><div class="ei-info"><span class="ei-title">' + (a.type === 'RADIUS_ENTER' ? 'Entered Radius' : 'Left Radius') + ': ' + a.vehicleId + '</span><span class="ei-sub">' + a.time + (dist ? ' — ' + dist : '') + '</span></div></div>';
  }).join('');
}

// Radius preset button handler (called from inline onclick)
function setRadiusPreset(meters) {
  state.alertRadius = meters;
  const slider = document.getElementById('driver-radius-slider');
  if (slider) slider.value = meters;
  const display = document.getElementById('driver-radius-display');
  if (display) display.textContent = meters >= 1000 ? (meters/1000).toFixed(1) + ' km' : meters + ' m';
  if (state.radiusCircles.driver) state.radiusCircles.driver.setRadius(meters);
  if (state.radiusCircles.driver_inner) state.radiusCircles.driver_inner.setRadius(meters * 0.6);
  document.querySelectorAll('.radius-preset-btn').forEach(btn => btn.classList.remove('active'));
  const labels = { 500: '500m', 1000: '1 km', 2000: '2 km', 5000: '5 km' };
  document.querySelectorAll('.radius-preset-btn').forEach(btn => {
    if (btn.textContent.trim() === labels[meters]) btn.classList.add('active');
  });
  if (state.activeSosEvent) {
    API.post('/api/sos/radius', { vehicleId: state.user.vehicleId || 'AMB-001', radius: meters });
  }
}

// Request browser notification permission on load
if ('Notification' in window && Notification.permission === 'default') {
  Notification.requestPermission();
}

// Start broadcasting vehicle GPS to server for proximity checks
function startVehicleLocationBroadcast() {
  if (!state.socket || !state.user || state.user.role !== 'vehicle') return;
  const send = () => {
    if (!state.vehicleLat || !state.vehicleLng) return;
    state.socket.emit('vehicle:location', { userId: state.user.id, lat: state.vehicleLat, lng: state.vehicleLng });
  };
  send();
  setInterval(send, 5000);
}
