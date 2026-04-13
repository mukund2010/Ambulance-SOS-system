const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');

const DB_FILE = path.join(__dirname, 'data', 'db.json');

// Ensure data directory exists
if (!fs.existsSync(path.join(__dirname, 'data'))) {
  fs.mkdirSync(path.join(__dirname, 'data'), { recursive: true });
}

// Default database structure
const defaultDB = {
  users: [],
  hospitals: [],
  sos_events: [],
  ambulances: [],
  sos_requests: []  // Patient SOS requests
};

// Load or initialize DB
function loadDB() {
  if (!fs.existsSync(DB_FILE)) {
    saveDB(defaultDB);
    return JSON.parse(JSON.stringify(defaultDB));
  }
  try {
    return JSON.parse(fs.readFileSync(DB_FILE, 'utf-8'));
  } catch {
    saveDB(defaultDB);
    return JSON.parse(JSON.stringify(defaultDB));
  }
}

function saveDB(data) {
  fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
}

// Initialize with seed data
function initializeDB() {
  let db = loadDB();
  
  // Only seed if users list is empty or hospitals are fewer than 10 (to force reseed for new hospital data)
  if (db.users.length === 0 || db.hospitals.length < 10) {
    const salt = bcrypt.genSaltSync(10);
    db.users = [
      {
        id: 'u1',
        username: 'driver1',
        password: bcrypt.hashSync('driver123', salt),
        role: 'driver',
        name: 'Rohit Jain',
        vehicleId: 'AMB-001',
        phone: '+91-9876543210'
      },
      {
        id: 'u2',
        username: 'driver2',
        password: bcrypt.hashSync('driver123', salt),
        role: 'driver',
        name: 'Suresh Patel',
        vehicleId: 'AMB-002',
        phone: '+91-9876543211'
      },
      {
        id: 'u3',
        username: 'traffic1',
        password: bcrypt.hashSync('traffic123', salt),
        role: 'traffic',
        name: 'Officer Mehta',
        zone: 'Zone A - Central',
        phone: '+91-9876543212'
      },
      {
        id: 'u4',
        username: 'traffic2',
        password: bcrypt.hashSync('traffic123', salt),
        role: 'traffic',
        name: 'Officer Singh',
        zone: 'Zone B - North',
        phone: '+91-9876543213'
      },
      {
        id: 'u5',
        username: 'hospital1',
        password: bcrypt.hashSync('hospital123', salt),
        role: 'hospital',
        name: 'Dr. Anika Sharma',
        hospitalId: 'h1',
        department: 'Emergency & Trauma',
        phone: '+91-9876543214'
      },
      {
        id: 'u6',
        username: 'hospital2',
        password: bcrypt.hashSync('hospital123', salt),
        role: 'hospital',
        name: 'Dr. Vikram Nair',
        hospitalId: 'h2',
        department: 'Critical Care',
        phone: '+91-9876543215'
      },
      {
        id: 'u7',
        username: 'vehicle1',
        password: bcrypt.hashSync('vehicle123', salt),
        role: 'vehicle',
        name: 'Priya Desai',
        vehicleNo: 'MH-01-AB-1234',
        phone: '+91-9876543216'
      },
      // New Delhi-based users
      {
        id: 'u8',
        username: 'driver3',
        password: bcrypt.hashSync('driver123', salt),
        role: 'driver',
        name: 'Amit Sharma',
        vehicleId: 'AMB-003',
        phone: '+91-9876543217'
      },
      {
        id: 'u9',
        username: 'driver4',
        password: bcrypt.hashSync('driver123', salt),
        role: 'driver',
        name: 'Pooja Singh',
        vehicleId: 'AMB-004',
        phone: '+91-9876543218'
      },
      {
        id: 'u10',
        username: 'hospital3',
        password: bcrypt.hashSync('hospital123', salt),
        role: 'hospital',
        name: 'Dr. Rohan Gupta',
        hospitalId: 'h3',
        department: 'Emergency Medicine',
        phone: '+91-9876543219'
      },
      {
        id: 'u11',
        username: 'hospital4',
        password: bcrypt.hashSync('hospital123', salt),
        role: 'hospital',
        name: 'Dr. Neha Verma',
        hospitalId: 'h4',
        department: 'Trauma Care',
        phone: '+91-9876543220'
      },
      {
        id: 'u12',
        username: 'hospital5',
        password: bcrypt.hashSync('hospital123', salt),
        role: 'hospital',
        name: 'Dr. Alok Jain',
        hospitalId: 'h5',
        department: 'Cardiology',
        phone: '+91-9876543221'
      },
      {
        id: 'u13',
        username: 'hospital6',
        password: bcrypt.hashSync('hospital123', salt),
        role: 'hospital',
        name: 'Dr. Suman Devi',
        hospitalId: 'h6',
        department: 'General Surgery',
        phone: '+91-9876543222'
      },
      {
        id: 'u14',
        username: 'hospital7',
        password: bcrypt.hashSync('hospital123', salt),
        role: 'hospital',
        name: 'Dr. Vivek Kumar',
        hospitalId: 'h7',
        department: 'Orthopedics',
        phone: '+91-9876543223'
      },
      {
        id: 'u15',
        username: 'hospital8',
        password: bcrypt.hashSync('hospital123', salt),
        role: 'hospital',
        name: 'Dr. Ritu Sharma',
        hospitalId: 'h8',
        department: 'Pediatrics',
        phone: '+91-9876543224'
      },
      {
        id: 'u16',
        username: 'hospital9',
        password: bcrypt.hashSync('hospital123', salt),
        role: 'hospital',
        name: 'Dr. Manoj Yadav',
        hospitalId: 'h9',
        department: 'Neurology',
        phone: '+91-9876543225'
      },
      {
        id: 'u17',
        username: 'hospital10',
        password: bcrypt.hashSync('hospital123', salt),
        role: 'hospital',
        name: 'Dr. Kavita Singh',
        hospitalId: 'h10',
        department: 'Oncology',
        phone: '+91-9876543226'
      },
      {
        id: 'u18',
        username: 'hospital11',
        password: bcrypt.hashSync('hospital123', salt),
        role: 'hospital',
        name: 'Dr. Sanjay Kumar',
        hospitalId: 'h11',
        department: 'Emergency',
        phone: '+91-9876543227'
      },
      {
        id: 'u19',
        username: 'hospital12',
        password: bcrypt.hashSync('hospital123', salt),
        role: 'hospital',
        name: 'Dr. Preeti Gupta',
        hospitalId: 'h12',
        department: 'Critical Care',
        phone: '+91-9876543228'
      },
      {
        id: 'u20',
        username: 'hospital13',
        password: bcrypt.hashSync('hospital123', salt),
        role: 'hospital',
        name: 'Dr. Rajesh Singh',
        hospitalId: 'h13',
        department: 'Emergency',
        phone: '+91-9876543229'
      },
      {
        id: 'u21',
        username: 'hospital14',
        password: bcrypt.hashSync('hospital123', salt),
        role: 'hospital',
        name: 'Dr. Meena Kumari',
        hospitalId: 'h14',
        department: 'Trauma',
        phone: '+91-9876543230'
      },
      {
        id: 'u22',
        username: 'hospital15',
        password: bcrypt.hashSync('hospital123', salt),
        role: 'hospital',
        name: 'Dr. Arjun Reddy',
        hospitalId: 'h15',
        department: 'Emergency',
        phone: '+91-9876543231'
      },
      {
        id: 'u23',
        username: 'hospital16',
        password: bcrypt.hashSync('hospital123', salt),
        role: 'hospital',
        name: 'Dr. Shweta Sharma',
        hospitalId: 'h16',
        department: 'Critical Care',
        phone: '+91-9876543232'
      },
      {
        id: 'u24',
        username: 'hospital17',
        password: bcrypt.hashSync('hospital123', salt),
        role: 'hospital',
        name: 'Dr. Pankaj Kumar',
        hospitalId: 'h17',
        department: 'Emergency',
        phone: '+91-9876543233'
      },
      {
        id: 'u25',
        username: 'hospital18',
        password: bcrypt.hashSync('hospital123', salt),
        role: 'hospital',
        name: 'Dr. Divya Singh',
        hospitalId: 'h18',
        department: 'Trauma',
        phone: '+91-9876543234'
      },
      {
        id: 'u26',
        username: 'hospital19',
        password: bcrypt.hashSync('hospital123', salt),
        role: 'hospital',
        name: 'Dr. Vikas Gupta',
        hospitalId: 'h19',
        department: 'Emergency',
        phone: '+91-9876543235'
      },
      {
        id: 'u27',
        username: 'hospital20',
        password: bcrypt.hashSync('hospital123', salt),
        role: 'hospital',
        name: 'Dr. Pooja Devi',
        hospitalId: 'h20',
        department: 'Critical Care',
        phone: '+91-9876543236'
      },
      {
        id: 'u28',
        username: 'hospital21',
        password: bcrypt.hashSync('hospital123', salt),
        role: 'hospital',
        name: 'Dr. Rahul Kumar',
        hospitalId: 'h21',
        department: 'Emergency',
        phone: '+91-9876543237'
      },
      {
        id: 'u29',
        username: 'hospital22',
        password: bcrypt.hashSync('hospital123', salt),
        role: 'hospital',
        name: 'Dr. Sangeeta Singh',
        hospitalId: 'h22',
        department: 'Trauma',
        phone: '+91-9876543238'
      },
      // Patient user for SOS feature
      {
        id: 'u30',
        username: 'patient1',
        password: bcrypt.hashSync('patient123', salt),
        role: 'patient',
        name: 'Ravi Kumar',
        phone: '+91-9876500001'
      }
    ];

    db.hospitals = [
      // Delhi Hospitals
      {
        id: 'h1',
        name: 'AIIMS Delhi',
        lat: 28.5660,
        lng: 77.2088,
        address: 'Ansari Nagar, New Delhi',
        contact: '+91-11-26588500',
        beds: 2500,
        emergency: true,
        trauma: true
      },
      {
        id: 'h2',
        name: 'Safdarjung Hospital',
        lat: 28.5668,
        lng: 77.2099,
        address: 'Ansari Nagar East, New Delhi',
        contact: '+91-11-26165060',
        beds: 1531,
        emergency: true,
        trauma: true
      },
      {
        id: 'h3',
        name: 'Max Hospital Saket',
        lat: 28.5273,
        lng: 77.2180,
        address: 'Press Enclave Road, Saket, New Delhi',
        contact: '+91-11-26515050',
        beds: 500,
        emergency: true,
        trauma: true
      },
      {
        id: 'h4',
        name: 'Indraprastha Apollo Hospitals',
        lat: 28.5554,
        lng: 77.2910,
        address: 'Sarita Vihar, Delhi Mathura Road, New Delhi',
        contact: '+91-11-26925858',
        beds: 700,
        emergency: true,
        trauma: true
      },
      {
        id: 'h5',
        name: 'Fortis Escorts Heart Institute',
        lat: 28.5606,
        lng: 77.2764,
        address: 'Okhla Road, Sukhdev Vihar, New Delhi',
        contact: '+91-11-26825000',
        beds: 310,
        emergency: true,
        trauma: false
      },
      {
        id: 'h6',
        name: 'Sir Ganga Ram Hospital',
        lat: 28.6360,
        lng: 77.1770,
        address: 'Rajinder Nagar, New Delhi',
        contact: '+91-11-25750000',
        beds: 675,
        emergency: true,
        trauma: true
      },
      {
        id: 'h7',
        name: 'Venkateshwar Hospital',
        lat: 28.6080,
        lng: 77.0570,
        address: 'Sector 18, Dwarka, New Delhi',
        contact: '+91-11-40500000',
        beds: 325,
        emergency: true,
        trauma: true
      },
      {
        id: 'h8',
        name: 'BLK-Max Hospital',
        lat: 28.6530,
        lng: 77.1730,
        address: 'Pusa Road, Rajendra Place, New Delhi',
        contact: '+91-11-30403040',
        beds: 650,
        emergency: true,
        trauma: true
      },
      // Gurgaon Hospitals
      {
        id: 'h9',
        name: 'Medanta - The Medicity',
        lat: 28.4289,
        lng: 77.0280,
        address: 'Sector 38, Gurugram, Haryana',
        contact: '+91-124-4141414',
        beds: 1250,
        emergency: true,
        trauma: true
      },
      {
        id: 'h10',
        name: 'Fortis Memorial Research Institute',
        lat: 28.4595,
        lng: 77.0266,
        address: 'Sector 44, Gurugram, Haryana',
        contact: '+91-124-4962222',
        beds: 1000,
        emergency: true,
        trauma: true
      },
      {
        id: 'h11',
        name: 'Artemis Hospital',
        lat: 28.4388,
        lng: 77.0709,
        address: 'Sector 51, Gurugram, Haryana',
        contact: '+91-124-6767999',
        beds: 400,
        emergency: true,
        trauma: true
      },
      {
        id: 'h12',
        name: 'Paras Hospitals Gurgaon',
        lat: 28.4600,
        lng: 77.0300,
        address: 'Sector 43, Gurugram, Haryana',
        contact: '+91-124-4585555',
        beds: 250,
        emergency: true,
        trauma: true
      },
      // Noida Hospitals
      {
        id: 'h13',
        name: 'Kailash Hospital & Heart Institute',
        lat: 28.5700,
        lng: 77.3200,
        address: 'H-33, Sector 27, Noida, Uttar Pradesh',
        contact: '+91-120-2444444',
        beds: 300,
        emergency: true,
        trauma: true
      },
      {
        id: 'h14',
        name: 'Fortis Hospital Noida',
        lat: 28.5700,
        lng: 77.3700,
        address: 'B-22, Sector 62, Noida, Uttar Pradesh',
        contact: '+91-120-4300222',
        beds: 200,
        emergency: true,
        trauma: true
      },
      {
        id: 'h15',
        name: 'Max Hospital Noida',
        lat: 28.5800,
        lng: 77.3300,
        address: 'W-3, Sector 19, Noida, Uttar Pradesh',
        contact: '+91-120-6629999',
        beds: 170,
        emergency: true,
        trauma: true
      },
      // Faridabad Hospitals
      {
        id: 'h16',
        name: 'Asian Institute of Medical Sciences',
        lat: 28.3900,
        lng: 77.3000,
        address: 'Badkal Flyover Road, Sector 21A, Faridabad, Haryana',
        contact: '+91-129-2877777',
        beds: 425,
        emergency: true,
        trauma: true
      },
      {
        id: 'h17',
        name: 'Sarvodaya Hospital & Research Centre',
        lat: 28.4000,
        lng: 77.3100,
        address: 'Sector 8, YMCA Road, Faridabad, Haryana',
        contact: '+91-129-4194444',
        beds: 350,
        emergency: true,
        trauma: true
      },
      // Ghaziabad Hospitals
      {
        id: 'h18',
        name: 'Yashoda Hospital & Research Centre',
        lat: 28.6700,
        lng: 77.4400,
        address: 'Hapur Road, Nehru Nagar III, Ghaziabad, Uttar Pradesh',
        contact: '+91-120-4188888',
        beds: 300,
        emergency: true,
        trauma: true
      },
      {
        id: 'h19',
        name: 'Max Hospital Vaishali',
        lat: 28.6400,
        lng: 77.3300,
        address: 'W-3, Sector 1, Vaishali, Ghaziabad, Uttar Pradesh',
        contact: '+91-120-4173000',
        beds: 300,
        emergency: true,
        trauma: true
      },
      {
        id: 'h20',
        name: 'Columbia Asia Hospital Ghaziabad',
        lat: 28.6800,
        lng: 77.4300,
        address: 'NH-24, Near Lal Kuan, Ghaziabad, Uttar Pradesh',
        contact: '+91-120-3989896',
        beds: 100,
        emergency: true,
        trauma: false
      },
      {
        id: 'h21',
        name: 'Sharda Hospital',
        lat: 28.4700,
        lng: 77.4900,
        address: 'Knowledge Park III, Greater Noida, Uttar Pradesh',
        contact: '+91-120-2328000',
        beds: 900,
        emergency: true,
        trauma: true
      },
      {
        id: 'h22',
        name: 'Jaypee Hospital',
        lat: 28.5700,
        lng: 77.4000,
        address: 'Sector 128, Noida, Uttar Pradesh',
        contact: '+91-120-2709000',
        beds: 525,
        emergency: true,
        trauma: true
      }
    ];

    db.ambulances = [
      {
        id: 'AMB-001',
        driverId: 'u1',
        driverName: 'Rohit Jain',
        lat: 28.6139, // Central Delhi (Connaught Place)
        lng: 77.2090, // Central Delhi (Connaught Place)
        status: 'idle',
        lastUpdate: new Date().toISOString()
      },
      {
        id: 'AMB-002',
        driverId: 'u2',
        driverName: 'Suresh Patel',
        lat: 28.6139, // Central Delhi (Connaught Place)
        lng: 77.2090, // Central Delhi (Connaught Place)
        status: 'idle',
        lastUpdate: new Date().toISOString()
      },
      {
        id: 'AMB-003',
        driverId: 'u8',
        driverName: 'Amit Sharma',
        lat: 28.6139, // Central Delhi (Connaught Place)
        lng: 77.2090, // Central Delhi (Connaught Place)
        status: 'idle',
        lastUpdate: new Date().toISOString()
      },
      {
        id: 'AMB-004',
        driverId: 'u9',
        driverName: 'Pooja Singh',
        lat: 28.6139, // Central Delhi (Connaught Place)
        lng: 77.2090, // Central Delhi (Connaught Place)
        status: 'idle',
        lastUpdate: new Date().toISOString()
      }
    ];

    db.sos_events = [];
    db.sos_requests = [];  // Patient SOS requests

    saveDB(db);
    console.log('[DB] Database initialized with seed data');
  }
  return db;
}

module.exports = {
  loadDB,
  saveDB,
  initializeDB
};
