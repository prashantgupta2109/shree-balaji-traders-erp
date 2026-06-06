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
  console.log('--- Starting Attendance API Verification Tests ---\n');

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

  // 2. Fetch attendance without token
  console.log('Test case: Get attendance records without Authorization header...');
  const unauthRes = await makeRequest('/api/attendance', 'GET');
  console.log(`Status: ${unauthRes.statusCode} (Expected: 401)`);
  if (unauthRes.statusCode === 401) {
    console.log('✅ Passed\n');
  } else {
    console.error('❌ Failed: Unauthorized access allowed.');
  }

  // 3. Fetch attendance as Worker (should fail)
  console.log('Test case: Get attendance records as Worker (should be forbidden)...');
  const forbiddenRes = await makeRequest('/api/attendance', 'GET', null, {
    'Authorization': `Bearer ${workerToken}`
  });
  console.log(`Status: ${forbiddenRes.statusCode} (Expected: 403)`);
  if (forbiddenRes.statusCode === 403) {
    console.log('✅ Passed\n');
  } else {
    console.error('❌ Failed: Worker was allowed access.');
  }

  // 4. Mark attendance sheet as Admin (Present check)
  console.log('Test case: Submit daily attendance sheet for "2026-06-06" (Present)...');
  const markPresentRes = await makeRequest('/api/attendance', 'POST', {
    project_id: 1,
    date: '2026-06-06',
    records: [
      { worker_id: 1, status: 'present' },
      { worker_id: 2, status: 'absent' }
    ]
  }, {
    'Authorization': `Bearer ${adminToken}`
  });
  console.log(`Status: ${markPresentRes.statusCode} (Expected: 200)`);
  if (markPresentRes.statusCode === 200) {
    console.log('✅ Passed\n');
  } else {
    console.error('❌ Failed to save attendance:', markPresentRes.body);
  }

  // 5. Fetch recent logs to check the presence and details
  console.log('Test case: Fetch recent attendance logs as Admin and verify content...');
  const logsRes = await makeRequest('/api/attendance?date=2026-06-06', 'GET', null, {
    'Authorization': `Bearer ${adminToken}`
  });
  console.log(`Status: ${logsRes.statusCode} (Expected: 200)`);
  if (logsRes.statusCode === 200 && Array.isArray(logsRes.body) && logsRes.body.length > 0) {
    const w1 = logsRes.body.find(l => l.worker_id === 1);
    const w2 = logsRes.body.find(l => l.worker_id === 2);
    if (w1 && w1.status === 'present' && w2 && w2.status === 'absent') {
      console.log('✅ Passed: Logs match expected present/absent statuses.\n');
    } else {
      console.error('❌ Failed: Log values do not match expected input. Logs returned:', logsRes.body);
    }
  } else {
    console.error('❌ Failed to fetch logs or empty list returned.');
  }

  // 6. Test Upsert: Mark attendance again for "2026-06-06" (Update worker 1 to Half Day)
  console.log('Test case: Submit attendance sheet again to update worker 1 status to "half_day" (Upsert check)...');
  const markUpsertRes = await makeRequest('/api/attendance', 'POST', {
    project_id: 1,
    date: '2026-06-06',
    records: [
      { worker_id: 1, status: 'half_day' }
    ]
  }, {
    'Authorization': `Bearer ${adminToken}`
  });
  console.log(`Status: ${markUpsertRes.statusCode} (Expected: 200)`);
  if (markUpsertRes.statusCode === 200) {
    console.log('Sheet successfully updated.\n');
  } else {
    console.error('❌ Failed to upsert attendance sheet.');
  }

  // 7. Verify upsert update was successful
  console.log('Test case: Fetch logs and check if worker 1 status was updated to "half_day"...');
  const verifyUpsertRes = await makeRequest('/api/attendance?date=2026-06-06', 'GET', null, {
    'Authorization': `Bearer ${adminToken}`
  });
  if (verifyUpsertRes.statusCode === 200 && Array.isArray(verifyUpsertRes.body)) {
    const w1 = verifyUpsertRes.body.find(l => l.worker_id === 1);
    if (w1 && w1.status === 'half_day') {
      console.log('✅ Passed: Database successfully updated existing record to half_day.\n');
    } else {
      console.error('❌ Failed: Worker status was not updated. Row:', w1);
    }
  } else {
    console.error('❌ Failed to load validation logs.');
  }

  console.log('--- Attendance API Verification Completed ---');
  process.exit(0);
}

runTests().catch(e => {
  console.error('Tests encountered error:', e);
  process.exit(1);
});
