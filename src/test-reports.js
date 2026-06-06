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
            headers: res.headers,
            body: JSON.parse(data)
          });
        } catch (e) {
          resolve({
            statusCode: res.statusCode,
            headers: res.headers,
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
  console.log('Ensuring test accounts exist for RBAC validation...');
  const passHash = hashPassword('password123');

  await pool.query(
    `INSERT INTO users (username, password_hash, role, full_name) 
     VALUES ('supervisor_test', $1, 'supervisor', 'Supervisor Account')
     ON CONFLICT (username) DO NOTHING`,
    [passHash]
  );

  await pool.query(
    `INSERT INTO users (username, password_hash, role, full_name) 
     VALUES ('worker_test', $1, 'worker', 'Worker Account')
     ON CONFLICT (username) DO NOTHING`,
    [passHash]
  );
}

async function runTests() {
  await seedTestUsers();

  console.log('\n--- Starting Reports Module API Integration Tests ---\n');

  // 1. Authenticate users to get tokens
  console.log('Logging in to acquire roles JWT tokens...');
  
  const adminRes = await makeRequest('/api/auth/login', 'POST', { username: 'admin', password: 'password123' });
  const adminToken = adminRes.body.token;

  const superRes = await makeRequest('/api/auth/login', 'POST', { username: 'supervisor_test', password: 'password123' });
  const superToken = superRes.body.token;

  const workerRes = await makeRequest('/api/auth/login', 'POST', { username: 'worker_test', password: 'password123' });
  const workerToken = workerRes.body.token;

  if (!adminToken || !superToken || !workerToken) {
    console.error('❌ Failed to acquire auth tokens.');
    process.exit(1);
  }
  console.log('Tokens successfully acquired.\n');

  // 2. Test Admin access to Financial Audit Ledger Excel (CSV)
  console.log('Test case: Admin downloads Financial Audit Ledger Excel (via query token)...');
  const finExcelRes = await makeRequest(`/api/reports/financial/excel?token=${adminToken}`, 'GET');
  console.log(`Status: ${finExcelRes.statusCode} (Expected: 200)`);
  console.log(`Content-Type: ${finExcelRes.headers['content-type']} (Expected: text/csv)`);
  if (
    finExcelRes.statusCode === 200 && 
    finExcelRes.headers['content-type'].includes('text/csv') &&
    finExcelRes.body.includes('Project Name,Status,Start Date,End Date,Contract Value (INR)')
  ) {
    console.log('✅ Passed. Financial Excel report downloaded successfully.\n');
  } else {
    console.error('❌ Failed: Invalid response headers or body.');
    process.exit(1);
  }

  // 3. Test Admin access to Financial Audit Ledger PDF (HTML Print View)
  console.log('Test case: Admin opens Financial Audit Ledger PDF print page...');
  const finPdfRes = await makeRequest(`/api/reports/financial/pdf?token=${adminToken}`, 'GET');
  console.log(`Status: ${finPdfRes.statusCode} (Expected: 200)`);
  if (
    finPdfRes.statusCode === 200 && 
    finPdfRes.body.includes('<title>Financial Audit Ledger - Shree Balaji Traders</title>') &&
    finPdfRes.body.includes('window.print()')
  ) {
    console.log('✅ Passed. Financial PDF print page generated successfully.\n');
  } else {
    console.error('❌ Failed: Print-friendly HTML is malformed.');
    process.exit(1);
  }

  // 4. Test Admin access to Worker Attendance Excel (CSV)
  console.log('Test case: Admin downloads Worker Attendance & Wages Excel...');
  const attExcelRes = await makeRequest(`/api/reports/attendance/excel?token=${adminToken}`, 'GET');
  console.log(`Status: ${attExcelRes.statusCode} (Expected: 200)`);
  console.log(`Content-Type: ${attExcelRes.headers['content-type']} (Expected: text/csv)`);
  if (
    attExcelRes.statusCode === 200 && 
    attExcelRes.headers['content-type'].includes('text/csv') &&
    attExcelRes.body.includes('Worker Name,Phone,Wage Type,Wage Rate')
  ) {
    console.log('✅ Passed. Attendance Excel report downloaded successfully.\n');
  } else {
    console.error('❌ Failed: Invalid response headers or body.');
    process.exit(1);
  }

  // 5. Test Admin access to Worker Attendance PDF (HTML Print View)
  console.log('Test case: Admin opens Worker Attendance & Wages PDF print page...');
  const attPdfRes = await makeRequest(`/api/reports/attendance/pdf?token=${adminToken}`, 'GET');
  console.log(`Status: ${attPdfRes.statusCode} (Expected: 200)`);
  if (
    attPdfRes.statusCode === 200 && 
    attPdfRes.body.includes('<title>Worker Timesheet & Wages - Shree Balaji Traders</title>') &&
    attPdfRes.body.includes('window.print()')
  ) {
    console.log('✅ Passed. Attendance PDF print page generated successfully.\n');
  } else {
    console.error('❌ Failed: Print-friendly HTML is malformed.');
    process.exit(1);
  }

  // 6. Test Supervisor access blocks (should be Forbidden 403)
  console.log('Test case: Supervisor tries to download Financial Excel (should fail 403)...');
  const superExcelRes = await makeRequest(`/api/reports/financial/excel?token=${superToken}`, 'GET');
  console.log(`Status: ${superExcelRes.statusCode} (Expected: 403)`);
  if (superExcelRes.statusCode === 403) {
    console.log('✅ Passed: Supervisor access is blocked.\n');
  } else {
    console.error('❌ Failed: Supervisor was allowed to access report.');
    process.exit(1);
  }

  // 7. Test Worker access blocks (should be Forbidden 403)
  console.log('Test case: Worker tries to download Attendance PDF print page (should fail 403)...');
  const workerPdfRes = await makeRequest(`/api/reports/attendance/pdf?token=${workerToken}`, 'GET');
  console.log(`Status: ${workerPdfRes.statusCode} (Expected: 403)`);
  if (workerPdfRes.statusCode === 403) {
    console.log('✅ Passed: Worker access is blocked.\n');
  } else {
    console.error('❌ Failed: Worker was allowed to access report.');
    process.exit(1);
  }

  console.log('--- All Reports Module Integration Tests Passed! ---');
  process.exit(0);
}

runTests().catch(err => {
  console.error('Test suite failed with runtime error:', err);
  process.exit(1);
});
