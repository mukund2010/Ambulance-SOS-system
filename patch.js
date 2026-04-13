const fs = require('fs');
let c = fs.readFileSync('public/app.js', 'utf8');

// Hook 1: call startVehicleLocationBroadcast after startVehicleGps
c = c.replace(
  'initVehicleMap();\n    startVehicleGps();\n    loadNearbyAmbulances();',
  'initVehicleMap();\n    startVehicleGps();\n    loadNearbyAmbulances();\n    startVehicleLocationBroadcast();'
);

// Hook 2: update radius circle as ambulance moves
c = c.replace(
  '// Send location to server if SOS is active\n  if (state.activeSosEvent) {\n    sendLocationUpdate();\n  }',
  '// Send location + update radius circle if SOS is active\n  if (state.activeSosEvent) {\n    sendLocationUpdate();\n    if (state.maps.driver) createOrUpdateRadiusCircle("driver", lat, lng, state.alertRadius);\n  }'
);

fs.writeFileSync('public/app.js', c);
const lines = c.split('\n').length;
console.log('OK - lines:', lines);
