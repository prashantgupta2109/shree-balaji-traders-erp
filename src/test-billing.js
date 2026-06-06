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

  console.log('\n--- Starting Billing Module API Integration Tests ---\n');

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

  // 2. Fetch baseline project details for ID 1
  console.log('Test case: Fetch baseline project details for ID 1 (Highway Bypass)...');
  const projectBaselineRes = await makeRequest('/api/projects/1', 'GET', null, {
    'Authorization': `Bearer ${adminToken}`
  });
  console.log(`Status: ${projectBaselineRes.statusCode} (Expected: 200)`);
  if (projectBaselineRes.statusCode !== 200) {
    console.error('❌ Failed: Unable to fetch baseline project info.');
    process.exit(1);
  }
  const baselineBilling = projectBaselineRes.body.billing || { total_billed: 0, total_received: 0 };
  console.log('Baseline Project Billing details:', baselineBilling);

  // 3. File a new RA Bill as Admin
  console.log('Test case: Admin files a new RA Bill (gross ₹50,000)...');
  const billNumber = 'TEST-RA-99';
  const grossAmount = 50000.00;
  const fileBillRes = await makeRequest('/api/billing', 'POST', {
    project_id: 1,
    bill_number: billNumber,
    gross_amount: grossAmount,
    submitted_date: '2026-06-06'
  }, {
    'Authorization': `Bearer ${adminToken}`
  });

  console.log(`Status: ${fileBillRes.statusCode} (Expected: 201)`);
  if (fileBillRes.statusCode === 201 && fileBillRes.body.id) {
    console.log('✅ Passed. Bill successfully registered in DB.');
  } else {
    console.error('❌ Failed: ', fileBillRes.body);
    process.exit(1);
  }
  const billId = fileBillRes.body.id;

  // 4. Record payment received against the bill as Admin
  console.log(`Test case: Admin records payment received against bill ID ${billId} (net ₹48,000)...`);
  const netAmount = 48000.00;
  const payBillRes = await makeRequest(`/api/billing/${billId}/payment`, 'POST', {
    net_amount_received: netAmount,
    payment_date: '2026-06-06',
    transaction_ref: 'NEFT-TEST-999'
  }, {
    'Authorization': `Bearer ${adminToken}`
  });

  console.log(`Status: ${payBillRes.statusCode} (Expected: 200)`);
  if (payBillRes.statusCode === 200) {
    console.log('✅ Passed. Payment successfully recorded in DB.');
  } else {
    console.error('❌ Failed: ', payBillRes.body);
    process.exit(1);
  }

  // 5. Fetch updated project details and verify aggregates
  console.log('Test case: Fetch project details again to check updated billing aggregates...');
  const projectUpdatedRes = await makeRequest('/api/projects/1', 'GET', null, {
    'Authorization': `Bearer ${adminToken}`
  });
  const updatedBilling = projectUpdatedRes.body.billing || { total_billed: 0, total_received: 0 };
  console.log('Updated Project Billing details:', updatedBilling);
  console.log(`Updated total billed: ₹${updatedBilling.total_billed} (Expected: ₹${parseFloat(baselineBilling.total_billed) + grossAmount})`);
  console.log(`Updated total received: ₹${updatedBilling.total_received} (Expected: ₹${parseFloat(baselineBilling.total_received) + netAmount})`);

  if (
    parseFloat(updatedBilling.total_billed) === parseFloat(baselineBilling.total_billed) + grossAmount &&
    parseFloat(updatedBilling.total_received) === parseFloat(baselineBilling.total_received) + netAmount
  ) {
    console.log('✅ Passed: Project billing aggregation is correct.\n');
  } else {
    console.error('❌ Failed: Discrepancy in billing calculations.');
    process.exit(1);
  }

  // 6. RBAC check: Supervisor can read bills ledger but cannot file bills or record payments
  console.log('Test case: Supervisor fetches bills ledger (should succeed 200)...');
  const superGetRes = await makeRequest('/api/billing', 'GET', null, {
    'Authorization': `Bearer ${superToken}`
  });
  console.log(`Status: ${superGetRes.statusCode} (Expected: 200)`);
  if (superGetRes.statusCode === 200 && Array.isArray(superGetRes.body)) {
    console.log('✅ Passed: Supervisor read access allowed.');
  } else {
    console.error('❌ Failed: Supervisor read blocked.');
    process.exit(1);
  }

  console.log('Test case: Supervisor tries to file a new bill (should be Forbidden 403)...');
  const superPostRes = await makeRequest('/api/billing', 'POST', {
    project_id: 1,
    bill_number: 'TEST-SUPER-01',
    gross_amount: 1000.00,
    submitted_date: '2026-06-06'
  }, {
    'Authorization': `Bearer ${superToken}`
  });
  console.log(`Status: ${superPostRes.statusCode} (Expected: 403)`);
  if (superPostRes.statusCode === 403) {
    console.log('✅ Passed: Supervisor bill filing blocked.');
  } else {
    console.error('❌ Failed: Supervisor was allowed to file bill.');
    process.exit(1);
  }

  console.log('Test case: Supervisor tries to record payment (should be Forbidden 403)...');
  const superPayRes = await makeRequest(`/api/billing/${billId}/payment`, 'POST', {
    net_amount_received: 1000.00,
    payment_date: '2026-06-06'
  }, {
    'Authorization': `Bearer ${superToken}`
  });
  console.log(`Status: ${superPayRes.statusCode} (Expected: 403)`);
  if (superPayRes.statusCode === 403) {
    console.log('✅ Passed: Supervisor payment recording blocked.\n');
  } else {
    console.error('❌ Failed: Supervisor was allowed to record payment.');
    process.exit(1);
  }

  // 7. RBAC check: Worker cannot read bills ledger, file bills or record payments
  console.log('Test case: Worker tries to fetch bills ledger (should be Forbidden 403)...');
  const workerGetRes = await makeRequest('/api/billing', 'GET', null, {
    'Authorization': `Bearer ${workerToken}`
  });
  console.log(`Status: ${workerGetRes.statusCode} (Expected: 403)`);
  if (workerGetRes.statusCode === 403) {
    console.log('✅ Passed: Worker read access blocked.');
  } else {
    console.error('❌ Failed: Worker was allowed to view bills.');
    process.exit(1);
  }

  console.log('Test case: Worker tries to file a bill (should be Forbidden 403)...');
  const workerPostRes = await makeRequest('/api/billing', 'POST', {
    project_id: 1,
    bill_number: 'TEST-WORKER-01',
    gross_amount: 1000.00,
    submitted_date: '2026-06-06'
  }, {
    'Authorization': `Bearer ${workerToken}`
  });
  console.log(`Status: ${workerPostRes.statusCode} (Expected: 403)`);
  if (workerPostRes.statusCode === 403) {
    console.log('✅ Passed: Worker writing bills blocked.');
  } else {
    console.error('❌ Failed: Worker was allowed to file bill.');
    process.exit(1);
  }

  console.log('--- All Billing Module Integration Tests Passed! ---');
  process.exit(0);
}

runTests().catch(err => {
  console.error('Test suite failed with runtime error:', err);
  process.exit(1);
});
