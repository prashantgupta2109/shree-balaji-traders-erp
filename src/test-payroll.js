const http = require('http');

const options = {
  hostname: '127.0.0.1',
  port: 5000,
  headers: {
    'Content-Type': 'application/json'
  }
};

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

async function runTests() {
  console.log('--- Starting Payroll & Salary API Verification Tests ---\n');

  // 1. Get JWT tokens
  console.log('Logging in as Admin...');
  const adminLogin = await makeRequest('/api/auth/login', 'POST', { username: 'admin', password: 'password123' });
  const adminToken = adminLogin.body.token;

  console.log('Logging in as Worker...');
  const workerLogin = await makeRequest('/api/auth/login', 'POST', { username: 'worker_test', password: 'password123' });
  const workerToken = workerLogin.body.token;

  if (!adminToken || !workerToken) {
    console.error('❌ Login failed: Token retrieval error.');
    process.exit(1);
  }
  console.log('Tokens acquired successfully.\n');

  // 2. Fetch payroll calculate without token
  console.log('Test case: Calculate salary estimate without Authorization header...');
  const unauthRes = await makeRequest('/api/payroll/calculate?worker_id=1&start_date=2026-06-01&end_date=2026-06-30', 'GET');
  console.log(`Status: ${unauthRes.statusCode} (Expected: 401)`);
  if (unauthRes.statusCode === 401) {
    console.log('✅ Passed\n');
  } else {
    console.error('❌ Failed: Unauthorized access allowed.');
  }

  // 3. Mark mock attendance sheet for calculation tests
  console.log('Filing attendance sheet for worker ID 1 (daily rate ₹600) on 2026-06-01, 2026-06-02, 2026-06-03...');
  await makeRequest('/api/attendance', 'POST', {
    project_id: 1,
    date: '2026-06-01',
    records: [{ worker_id: 1, status: 'present' }]
  }, { 'Authorization': `Bearer ${adminToken}` });

  await makeRequest('/api/attendance', 'POST', {
    project_id: 1,
    date: '2026-06-02',
    records: [{ worker_id: 1, status: 'half_day' }]
  }, { 'Authorization': `Bearer ${adminToken}` });

  await makeRequest('/api/attendance', 'POST', {
    project_id: 1,
    date: '2026-06-03',
    records: [{ worker_id: 1, status: 'absent' }]
  }, { 'Authorization': `Bearer ${adminToken}` });

  // 4. Calculate salary estimate for daily wage worker
  console.log('Test case: Calculate wage for daily wage worker ID 1 (Present + 0.5 * Half Day)...');
  const calcRes = await makeRequest('/api/payroll/calculate?worker_id=1&start_date=2026-06-01&end_date=2026-06-03', 'GET', null, {
    'Authorization': `Bearer ${adminToken}`
  });
  console.log(`Status: ${calcRes.statusCode} (Expected: 200)`);
  console.log('Calculated output:', calcRes.body);
  if (calcRes.statusCode === 200 && calcRes.body.calculatedAmount === 900) {
    // 1 Present (600) + 1 Half Day (300) + 1 Absent (0) = 900
    console.log('✅ Passed: Earnings correctly computed to ₹900.\n');
  } else {
    console.error('❌ Failed: Wrong calculation or status error.');
  }

  // 5. Submit payout log as Worker (should fail)
  console.log('Test case: Submit payout log as Worker (should be forbidden)...');
  const forbiddenRes = await makeRequest('/api/payroll', 'POST', {
    worker_id: 1,
    payout_period_start: '2026-06-01',
    payout_period_end: '2026-06-03',
    amount_paid: 900.00,
    payment_date: '2026-06-04'
  }, {
    'Authorization': `Bearer ${workerToken}`
  });
  console.log(`Status: ${forbiddenRes.statusCode} (Expected: 403)`);
  if (forbiddenRes.statusCode === 403) {
    console.log('✅ Passed\n');
  } else {
    console.error('❌ Failed: Worker was allowed access.');
  }

  // 6. Submit payout log as Admin (should succeed)
  console.log('Test case: Submit payout log as Admin...');
  const payoutRes = await makeRequest('/api/payroll', 'POST', {
    worker_id: 1,
    payout_period_start: '2026-06-01',
    payout_period_end: '2026-06-03',
    amount_paid: 900.00,
    payment_date: '2026-06-04',
    notes: 'June early wage payment'
  }, {
    'Authorization': `Bearer ${adminToken}`
  });
  console.log(`Status: ${payoutRes.statusCode} (Expected: 201)`);
  if (payoutRes.statusCode === 201) {
    console.log('✅ Passed: Payout successfully logged.\n');
  } else {
    console.error('❌ Failed to log payout.');
  }

  // 7. Get worker payout history
  console.log('Test case: Fetch payout history for worker 1...');
  const historyRes = await makeRequest('/api/payroll?worker_id=1', 'GET', null, {
    'Authorization': `Bearer ${adminToken}`
  });
  console.log(`Status: ${historyRes.statusCode} (Expected: 200)`);
  if (historyRes.statusCode === 200 && Array.isArray(historyRes.body) && historyRes.body.length > 0) {
    const p = historyRes.body[0];
    if (parseFloat(p.amount_paid) === 900.00 && p.notes === 'June early wage payment') {
      console.log('✅ Passed: Payout history matches logged records.\n');
    } else {
      console.error('❌ Failed: Payout ledger details do not match.');
    }
  } else {
    console.error('❌ Failed to fetch payout history.');
  }

  console.log('--- Payroll & Salary API Verification Completed ---');
  process.exit(0);
}

runTests().catch(e => {
  console.error('Tests encountered error:', e);
  process.exit(1);
});
