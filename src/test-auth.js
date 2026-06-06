const http = require('http');

const options = {
  hostname: '127.0.0.1',
  port: 5000,
  headers: {
    'Content-Type': 'application/json'
  }
};

// Helper for making requests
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
  console.log('--- Starting Authentication System Integration Tests ---\n');

  // Test 1: Fail Login (Wrong Password)
  console.log('Test 1: Login with invalid password...');
  try {
    const res1 = await makeRequest('/api/auth/login', 'POST', {
      username: 'admin',
      password: 'wrongpassword'
    });
    console.log(`Status: ${res1.statusCode} (Expected: 401)`);
    console.log(`Response:`, res1.body);
    if (res1.statusCode === 401 && res1.body.error === 'Invalid username or password.') {
      console.log('✅ Test 1 Passed.\n');
    } else {
      console.log('❌ Test 1 Failed.\n');
    }
  } catch (e) {
    console.error('❌ Test 1 Error:', e.message);
  }

  // Test 2: Success Login (Correct Password)
  console.log('Test 2: Login with valid admin credentials...');
  let token = '';
  try {
    const res2 = await makeRequest('/api/auth/login', 'POST', {
      username: 'admin',
      password: 'password123'
    });
    console.log(`Status: ${res2.statusCode} (Expected: 200)`);
    console.log(`Token acquired: ${res2.body.token ? 'YES' : 'NO'}`);
    if (res2.statusCode === 200 && res2.body.token) {
      token = res2.body.token;
      console.log('✅ Test 2 Passed.\n');
    } else {
      console.log('❌ Test 2 Failed.\n');
    }
  } catch (e) {
    console.error('❌ Test 2 Error:', e.message);
  }

  // Test 3: Access /me without Token
  console.log('Test 3: Access protected /me route without Token...');
  try {
    const res3 = await makeRequest('/api/auth/me', 'GET', null);
    console.log(`Status: ${res3.statusCode} (Expected: 401)`);
    console.log(`Response:`, res3.body);
    if (res3.statusCode === 401) {
      console.log('✅ Test 3 Passed.\n');
    } else {
      console.log('❌ Test 3 Failed.\n');
    }
  } catch (e) {
    console.error('❌ Test 3 Error:', e.message);
  }

  // Test 4: Access /me with Valid Token
  console.log('Test 4: Access protected /me route with Valid Token...');
  try {
    const res4 = await makeRequest('/api/auth/me', 'GET', null, {
      'Authorization': `Bearer ${token}`
    });
    console.log(`Status: ${res4.statusCode} (Expected: 200)`);
    console.log(`User Profile:`, res4.body);
    if (res4.statusCode === 200 && res4.body.user.username === 'admin') {
      console.log('✅ Test 4 Passed.\n');
    } else {
      console.log('❌ Test 4 Failed.\n');
    }
  } catch (e) {
    console.error('❌ Test 4 Error:', e.message);
  }

  console.log('--- Authentication Tests Completed ---');
}

runTests();
