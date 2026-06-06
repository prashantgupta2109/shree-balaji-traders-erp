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
  console.log('--- Starting Workers API Verification Tests ---\n');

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

  // 2. Fetch workers list without token
  console.log('Test case: Get workers list without Authorization header...');
  const unauthRes = await makeRequest('/api/workers', 'GET');
  console.log(`Status: ${unauthRes.statusCode} (Expected: 401)`);
  if (unauthRes.statusCode === 401) {
    console.log('✅ Passed\n');
  } else {
    console.error('❌ Failed: Unauthorized access allowed.');
  }

  // 3. Fetch workers list as Worker (RBAC check)
  console.log('Test case: Get workers list as a Worker (should be forbidden)...');
  const forbiddenRes = await makeRequest('/api/workers', 'GET', null, {
    'Authorization': `Bearer ${workerToken}`
  });
  console.log(`Status: ${forbiddenRes.statusCode} (Expected: 403)`);
  if (forbiddenRes.statusCode === 403) {
    console.log('✅ Passed\n');
  } else {
    console.error('❌ Failed: Worker was allowed access.');
  }

  // 4. Fetch workers list as Admin (success check)
  console.log('Test case: Get workers list as an Admin...');
  const workersRes = await makeRequest('/api/workers', 'GET', null, {
    'Authorization': `Bearer ${adminToken}`
  });
  console.log(`Status: ${workersRes.statusCode} (Expected: 200)`);
  if (workersRes.statusCode === 200 && Array.isArray(workersRes.body) && workersRes.body.length > 0) {
    console.log(`✅ Passed: Found ${workersRes.body.length} workers. First worker: "${workersRes.body[0].full_name}"\n`);
  } else {
    console.error('❌ Failed: Could not load workers list.');
  }

  // 5. Fetch details of a specific worker
  if (workersRes.body && workersRes.body.length > 0) {
    const targetId = workersRes.body[0].id;
    console.log(`Test case: Get worker details for worker ID ${targetId} as Admin...`);
    const workerDetailRes = await makeRequest(`/api/workers/${targetId}`, 'GET', null, {
      'Authorization': `Bearer ${adminToken}`
    });
    console.log(`Status: ${workerDetailRes.statusCode} (Expected: 200)`);
    if (workerDetailRes.statusCode === 200 && workerDetailRes.body.id === targetId) {
      console.log(`✅ Passed: Loaded detail. Name: "${workerDetailRes.body.full_name}", Token: "${workerDetailRes.body.qr_code_token}"\n`);
    } else {
      console.error('❌ Failed: Could not load worker detail.');
    }
  }

  // 6. Fetch details of non-existing worker
  console.log('Test case: Get worker details for non-existing worker ID 99999...');
  const invalidRes = await makeRequest('/api/workers/99999', 'GET', null, {
    'Authorization': `Bearer ${adminToken}`
  });
  console.log(`Status: ${invalidRes.statusCode} (Expected: 404)`);
  if (invalidRes.statusCode === 404) {
    console.log('✅ Passed\n');
  } else {
    console.error('❌ Failed: Expected 404, got ' + invalidRes.statusCode);
  }

  console.log('--- Workers API Verification Completed ---');
  process.exit(0);
}

runTests().catch(e => {
  console.error('Tests encountered error:', e);
  process.exit(1);
});
