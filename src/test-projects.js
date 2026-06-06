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
  console.log('--- Starting Projects API Verification Tests ---\n');

  // 1. Get JWT token
  console.log('Logging in to acquire token...');
  const loginRes = await makeRequest('/api/auth/login', 'POST', { username: 'admin', password: 'password123' });
  const token = loginRes.body.token;
  if (!token) {
    console.error('❌ Login failed: No token returned');
    process.exit(1);
  }
  console.log('Token acquired successfully.\n');

  // 2. Fetch projects list without authorization header
  console.log('Test case: Get projects without Authorization header...');
  const unauthorizedRes = await makeRequest('/api/projects', 'GET');
  console.log(`Status: ${unauthorizedRes.statusCode} (Expected: 401)`);
  if (unauthorizedRes.statusCode === 401) {
    console.log('✅ Passed\n');
  } else {
    console.error('❌ Failed: Unauthorized access allowed or returned wrong status code.');
  }

  // 3. Fetch projects list with authorization header
  console.log('Test case: Get projects with valid JWT token...');
  const projectsRes = await makeRequest('/api/projects', 'GET', null, {
    'Authorization': `Bearer ${token}`
  });
  console.log(`Status: ${projectsRes.statusCode} (Expected: 200)`);
  if (projectsRes.statusCode === 200 && Array.isArray(projectsRes.body) && projectsRes.body.length > 0) {
    console.log(`✅ Passed: Found ${projectsRes.body.length} projects. First project: "${projectsRes.body[0].name}"\n`);
  } else {
    console.error('❌ Failed: Could not load projects list or returned empty/wrong format.');
  }

  // 4. Fetch details of the first project
  if (projectsRes.body && projectsRes.body.length > 0) {
    const targetId = projectsRes.body[0].id;
    console.log(`Test case: Get project details for project ID ${targetId}...`);
    const projectDetailRes = await makeRequest(`/api/projects/${targetId}`, 'GET', null, {
      'Authorization': `Bearer ${token}`
    });
    console.log(`Status: ${projectDetailRes.statusCode} (Expected: 200)`);
    if (projectDetailRes.statusCode === 200 && projectDetailRes.body.id === targetId) {
      console.log(`✅ Passed: Successfully loaded detail. Name: "${projectDetailRes.body.name}"\n`);
    } else {
      console.error('❌ Failed: Could not load project detail.');
    }
  }

  // 5. Fetch details of non-existing project
  console.log('Test case: Get project details for non-existing project ID 99999...');
  const invalidDetailRes = await makeRequest('/api/projects/99999', 'GET', null, {
    'Authorization': `Bearer ${token}`
  });
  console.log(`Status: ${invalidDetailRes.statusCode} (Expected: 404)`);
  if (invalidDetailRes.statusCode === 404) {
    console.log('✅ Passed\n');
  } else {
    console.error('❌ Failed: Returned status code other than 404.');
  }

  console.log('--- Projects API Verification Completed ---');
  process.exit(0);
}

runTests().catch(e => {
  console.error('Tests encountered error:', e);
  process.exit(1);
});
