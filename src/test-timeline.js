const http = require('http');
const { pool } = require('./config/db');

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
  console.log('\n--- Starting Progress Photo Gallery Timeline API Integration Tests ---\n');

  // 1. Authenticate users to get tokens
  console.log('Logging in to acquire roles JWT tokens...');
  
  const adminRes = await makeRequest('/api/auth/login', 'POST', { username: 'admin', password: 'password123' });
  const adminToken = adminRes.body.token;

  if (!adminToken) {
    console.error('❌ Failed to acquire auth tokens.');
    process.exit(1);
  }
  console.log('Tokens successfully acquired.\n');

  // Fetch a project ID to use in testing
  const projectsRes = await pool.query('SELECT id FROM projects ORDER BY id ASC LIMIT 1');
  if (projectsRes.rows.length === 0) {
    console.error('❌ Failed: Need at least 1 project in the database.');
    process.exit(1);
  }
  const projectId = projectsRes.rows[0].id;

  // 2. Fetch progress photos as admin
  console.log(`Test case: Fetch progress photos for Project ID ${projectId}...`);
  const photosRes = await makeRequest(`/api/projects/${projectId}/photos`, 'GET', null, {
    'Authorization': `Bearer ${adminToken}`
  });
  
  console.log(`Status: ${photosRes.statusCode} (Expected: 200)`);
  if (photosRes.statusCode !== 200) {
    console.error('❌ Failed: Unable to fetch progress photos.', photosRes.body);
    process.exit(1);
  }
  console.log(`✅ Passed. Successfully retrieved ${photosRes.body.length} progress photos.`);

  // 3. Verify chronological sorting logic (ASC: oldest first for forward-moving timeline, DESC: newest first from database API)
  if (photosRes.body.length > 1) {
    console.log('Test case: Verify chronological sorting consistency...');
    const times = photosRes.body.map(p => new Date(p.uploaded_at).getTime());
    let isStrictlyDesc = true;
    for (let i = 0; i < times.length - 1; i++) {
      if (times[i] < times[i + 1]) {
        isStrictlyDesc = false;
      }
    }
    console.log(`Photos sorted chronologically in DESC order from API: ${isStrictlyDesc}`);
    if (!isStrictlyDesc) {
      console.error('❌ Failed: Database query is not returned DESC by default.');
      process.exit(1);
    }
    console.log('✅ Passed. Chronological DESC sorting verified. Frontend reversal will correctly list them ASC (oldest first).');
  } else {
    console.log('ℹ️ Note: Skipping sorting order check due to insufficient progress photo records (need > 1).');
  }

  console.log('\n--- All Timeline Gallery Tests Passed! ---');
  process.exit(0);
}

runTests().catch(err => {
  console.error('Test suite failed with runtime error:', err);
  process.exit(1);
});
