const http = require('http');
const crypto = require('crypto');
const { pool } = require('./config/db');

const options = {
  hostname: '127.0.0.1',
  port: 5000,
  headers: {
    'Content-Type': 'application/json'
  }
};

function hashPassword(password) {
  return crypto.createHash('sha256').update(password).digest('hex');
}

function makeRequest(path, method, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const reqOptions = {
      ...options,
      path,
      method,
      headers: {
        ...options.headers,
        ...headers
      }
    };

    const req = http.request(reqOptions, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try {
          resolve({
            statusCode: res.statusCode,
            body: JSON.parse(data)
          });
        } catch (e) {
          resolve({
            statusCode: res.statusCode,
            body: data
          });
        }
      });
    });

    req.on('error', (err) => reject(err));

    if (body) {
      req.write(JSON.stringify(body));
    }
    req.end();
  });
}

async function seedTestUsers() {
  console.log('Seeding test users for RBAC testing...');
  const supervisorHash = hashPassword('password123');
  const workerHash = hashPassword('password123');

  // Insert Supervisor if not exists
  await pool.query(
    `INSERT INTO users (username, password_hash, role, full_name) 
     VALUES ('supervisor_test', $1, 'supervisor', 'Supervisor Account')
     ON CONFLICT (username) DO NOTHING`,
    [supervisorHash]
  );

  // Insert Worker if not exists
  await pool.query(
    `INSERT INTO users (username, password_hash, role, full_name) 
     VALUES ('worker_test', $1, 'worker', 'Worker Account')
     ON CONFLICT (username) DO NOTHING`,
    [workerHash]
  );
  console.log('Test users successfully seeded.\n');
}

async function runRbacTests() {
  await seedTestUsers();

  console.log('--- Starting Role-Based Access Control (RBAC) Tests ---\n');

  // 1. Get Tokens for all roles
  console.log('Acquiring JWT tokens for all roles...');
  
  const adminRes = await makeRequest('/api/auth/login', 'POST', { username: 'admin', password: 'password123' });
  const adminToken = adminRes.body.token;

  const superRes = await makeRequest('/api/auth/login', 'POST', { username: 'supervisor_test', password: 'password123' });
  const superToken = superRes.body.token;

  const workerRes = await makeRequest('/api/auth/login', 'POST', { username: 'worker_test', password: 'password123' });
  const workerToken = workerRes.body.token;

  console.log(`Tokens Acquired: Admin (${adminToken ? 'OK':'FAIL'}), Supervisor (${superToken ? 'OK':'FAIL'}), Worker (${workerToken ? 'OK':'FAIL'})\n`);

  const testCases = [
    // Admin Permissions
    { name: 'Admin accessing Admin-Only', token: adminToken, path: '/api/test/admin-only', expectedStatus: 200 },
    { name: 'Admin accessing Supervisor-Or-Admin', token: adminToken, path: '/api/test/supervisor-or-admin', expectedStatus: 200 },
    { name: 'Admin accessing Any-Role', token: adminToken, path: '/api/test/any-role', expectedStatus: 200 },
    
    // Supervisor Permissions
    { name: 'Supervisor accessing Admin-Only', token: superToken, path: '/api/test/admin-only', expectedStatus: 403 },
    { name: 'Supervisor accessing Supervisor-Or-Admin', token: superToken, path: '/api/test/supervisor-or-admin', expectedStatus: 200 },
    { name: 'Supervisor accessing Any-Role', token: superToken, path: '/api/test/any-role', expectedStatus: 200 },
    
    // Worker Permissions
    { name: 'Worker accessing Admin-Only', token: workerToken, path: '/api/test/admin-only', expectedStatus: 403 },
    { name: 'Worker accessing Supervisor-Or-Admin', token: workerToken, path: '/api/test/supervisor-or-admin', expectedStatus: 403 },
    { name: 'Worker accessing Any-Role', token: workerToken, path: '/api/test/any-role', expectedStatus: 200 },
  ];

  let passed = 0;
  for (const tc of testCases) {
    console.log(`Running: ${tc.name}...`);
    try {
      const res = await makeRequest(tc.path, 'GET', null, {
        'Authorization': `Bearer ${tc.token}`
      });
      console.log(`Status: ${res.statusCode} (Expected: ${tc.expectedStatus})`);
      if (res.statusCode === tc.expectedStatus) {
        console.log('✅ Passed\n');
        passed++;
      } else {
        console.log(`❌ Failed: Response was`, res.body, `\n`);
      }
    } catch (e) {
      console.log(`❌ Error: ${e.message}\n`);
    }
  }

  console.log(`--- RBAC Verification Result: ${passed}/${testCases.length} Passed ---`);
  process.exit(0);
}

runRbacTests().catch(e => {
  console.error('Test suite failed:', e);
  process.exit(1);
});
