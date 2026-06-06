const http = require('http');
const crypto = require('crypto');
const { pool } = require('./config/db');

const options = {
  hostname: '127.0.0.1',
  port: 5000,
  headers: {}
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
      if (Buffer.isBuffer(body)) {
        req.write(body);
      } else {
        req.write(JSON.stringify(body));
      }
    }
    req.end();
  });
}

function makeUploadRequest(path, filename, fileContent, token) {
  const boundary = '----TestBoundary' + Math.random().toString(16).substring(2);
  const fieldName = 'file';

  const bodyBuffer = Buffer.concat([
    Buffer.from(`--${boundary}\r\n`),
    Buffer.from(`Content-Disposition: form-data; name="${fieldName}"; filename="${filename}"\r\n`),
    Buffer.from('Content-Type: text/plain\r\n\r\n'),
    Buffer.from(fileContent),
    Buffer.from(`\r\n--${boundary}--\r\n`)
  ]);

  return makeRequest(path, 'POST', bodyBuffer, {
    'Content-Type': `multipart/form-data; boundary=${boundary}`,
    'Authorization': `Bearer ${token}`
  });
}

async function runTests() {
  console.log('\n--- Starting Document Upload System API Integration Tests ---\n');

  // 1. Authenticate users to get tokens
  console.log('Logging in to acquire roles JWT tokens...');
  
  const adminRes = await makeRequest('/api/auth/login', 'POST', { username: 'admin', password: 'password123' }, { 'Content-Type': 'application/json' });
  const adminToken = adminRes.body.token;

  const superRes = await makeRequest('/api/auth/login', 'POST', { username: 'supervisor_test', password: 'password123' }, { 'Content-Type': 'application/json' });
  const superToken = superRes.body.token;

  const workerRes = await makeRequest('/api/auth/login', 'POST', { username: 'worker_test', password: 'password123' }, { 'Content-Type': 'application/json' });
  const workerToken = workerRes.body.token;

  if (!adminToken || !superToken || !workerToken) {
    console.error('❌ Failed to acquire auth tokens.');
    process.exit(1);
  }
  console.log('Tokens successfully acquired.\n');

  // Fetch a valid project and worker to use in testing
  const projectsRes = await pool.query('SELECT id FROM projects ORDER BY id ASC LIMIT 1');
  const workersRes = await pool.query('SELECT id FROM workers ORDER BY id ASC LIMIT 1');
  if (projectsRes.rows.length === 0 || workersRes.rows.length === 0) {
    console.error('❌ Failed: Need at least 1 project and 1 worker in the database.');
    process.exit(1);
  }
  const projectId = projectsRes.rows[0].id;
  const workerId = workersRes.rows[0].id;

  // 2. Upload file as admin
  console.log('Test case: Authenticated Admin uploads a document...');
  const testFileName = 'contract-sample.pdf';
  const testFileContent = 'PDF contract mockup stream content';
  
  const uploadRes = await makeUploadRequest('/api/upload', testFileName, testFileContent, adminToken);
  console.log(`Status: ${uploadRes.statusCode} (Expected: 201)`);
  if (uploadRes.statusCode !== 201 || !uploadRes.body.url) {
    console.error('❌ Failed: Admin upload rejected.', uploadRes.body);
    process.exit(1);
  }
  const uploadedUrl = uploadRes.body.url;
  console.log(`✅ Passed. Uploaded successfully to path: ${uploadedUrl}\n`);

  // 3. Verify static secure file downloading
  console.log('Test case: Get uploaded file WITH query token parameter...');
  const getWithTokenRes = await makeRequest(`${uploadedUrl}?token=${adminToken}`, 'GET', null);
  console.log(`Status: ${getWithTokenRes.statusCode} (Expected: 200)`);
  if (getWithTokenRes.statusCode !== 200 || getWithTokenRes.body !== testFileContent) {
    console.error('❌ Failed: Secure download with token failed or content mismatch.');
    process.exit(1);
  }
  console.log('✅ Passed. Secure static download successful with matching content.\n');

  console.log('Test case: Get uploaded file WITHOUT query token parameter...');
  const getNoTokenRes = await makeRequest(uploadedUrl, 'GET', null);
  console.log(`Status: ${getNoTokenRes.statusCode} (Expected: 401)`);
  if (getNoTokenRes.statusCode !== 401) {
    console.error('❌ Failed: Static uploads allowed unauthenticated accesses.');
    process.exit(1);
  }
  console.log('✅ Passed. Unauthenticated access blocked.\n');

  console.log('Test case: Get uploaded file WITH invalid query token parameter...');
  const getBadTokenRes = await makeRequest(`${uploadedUrl}?token=invalid_token_xyz`, 'GET', null);
  console.log(`Status: ${getBadTokenRes.statusCode} (Expected: 403)`);
  if (getBadTokenRes.statusCode !== 403) {
    console.error('❌ Failed: Static uploads allowed access using invalid token.');
    process.exit(1);
  }
  console.log('✅ Passed. Access with invalid token blocked.\n');

  // 4. Update Project Contract URL (Admin)
  console.log(`Test case: Admin updates project ID ${projectId} contract_url...`);
  const projectUpdateRes = await makeRequest(`/api/projects/${projectId}`, 'PUT', {
    contract_url: uploadedUrl
  }, {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${adminToken}`
  });
  console.log(`Status: ${projectUpdateRes.statusCode} (Expected: 200)`);
  if (projectUpdateRes.statusCode !== 200 || projectUpdateRes.body.contract_url !== uploadedUrl) {
    console.error('❌ Failed project contract update.', projectUpdateRes.body);
    process.exit(1);
  }
  console.log('✅ Passed. DB updated with project contract_url.\n');

  // 5. Update Worker Aadhar URL inside supporting_docs (Admin)
  console.log(`Test case: Admin updates worker ID ${workerId} supporting_docs with aadhar_url...`);
  const workerUpdateRes = await makeRequest(`/api/workers/${workerId}`, 'PUT', {
    supporting_docs: { aadhar_url: uploadedUrl, label: 'Verified Aadhar PDF' }
  }, {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${adminToken}`
  });
  console.log(`Status: ${workerUpdateRes.statusCode} (Expected: 200)`);
  if (workerUpdateRes.statusCode !== 200 || !workerUpdateRes.body.supporting_docs || workerUpdateRes.body.supporting_docs.aadhar_url !== uploadedUrl) {
    console.error('❌ Failed worker supporting_docs update.', workerUpdateRes.body);
    process.exit(1);
  }
  console.log('✅ Passed. DB updated with worker Aadhar inside supporting_docs.\n');

  // 6. Submit Government RA Bill with bill_url (Admin)
  console.log(`Test case: Admin files a new RA bill including bill_url...`);
  const randomBillNum = 'RA-' + Math.floor(Math.random() * 1000000);
  const billRes = await makeRequest('/api/billing', 'POST', {
    project_id: projectId,
    bill_number: randomBillNum,
    gross_amount: 1500000.00,
    submitted_date: '2026-06-06',
    bill_url: uploadedUrl
  }, {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${adminToken}`
  });
  console.log(`Status: ${billRes.statusCode} (Expected: 201)`);
  if (billRes.statusCode !== 201 || billRes.body.bill_url !== uploadedUrl) {
    console.error('❌ Failed: Admin billing submission failed.', billRes.body);
    process.exit(1);
  }
  console.log('✅ Passed. RA bill logged with bill_url in database.\n');

  // 7. Add Progress Site Photo (Supervisor)
  console.log(`Test case: Supervisor submits progress photo for project ID ${projectId}...`);
  const photoRes = await makeRequest(`/api/projects/${projectId}/photos`, 'POST', {
    photo_url: uploadedUrl,
    description: 'Highway grading preparation photo'
  }, {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${superToken}`
  });
  console.log(`Status: ${photoRes.statusCode} (Expected: 201)`);
  if (photoRes.statusCode !== 201 || photoRes.body.photo_url !== uploadedUrl) {
    console.error('❌ Failed: Supervisor progress photo submission failed.', photoRes.body);
    process.exit(1);
  }
  console.log('✅ Passed. Progress photo logged successfully.\n');

  // 8. Retrieve progress photos
  console.log(`Test case: Get progress photos for project ID ${projectId}...`);
  const getPhotosRes = await makeRequest(`/api/projects/${projectId}/photos`, 'GET', null, {
    'Authorization': `Bearer ${workerToken}`
  });
  console.log(`Status: ${getPhotosRes.statusCode} (Expected: 200)`);
  if (getPhotosRes.statusCode !== 200 || getPhotosRes.body.length === 0) {
    console.error('❌ Failed: Unable to retrieve progress photos.', getPhotosRes.body);
    process.exit(1);
  }
  console.log(`✅ Passed. Successfully retrieved ${getPhotosRes.body.length} progress photos.\n`);

  // 9. RBAC validation: Supervisor cannot update project contract_url
  console.log(`Test case: Supervisor tries to update project contract_url (should be Forbidden 403)...`);
  const superProjPut = await makeRequest(`/api/projects/${projectId}`, 'PUT', {
    contract_url: '/uploads/fake-contract.pdf'
  }, {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${superToken}`
  });
  console.log(`Status: ${superProjPut.statusCode} (Expected: 403)`);
  if (superProjPut.statusCode !== 403) {
    console.error('❌ Failed: Supervisor was allowed to update project contracts.');
    process.exit(1);
  }
  console.log('✅ Passed. Supervisor contract modification blocked.\n');

  // 10. RBAC validation: Worker cannot upload progress photos
  console.log(`Test case: Worker tries to submit a progress photo (should be Forbidden 403)...`);
  const workerPhotoPost = await makeRequest(`/api/projects/${projectId}/photos`, 'POST', {
    photo_url: '/uploads/some-photo.jpg'
  }, {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${workerToken}`
  });
  console.log(`Status: ${workerPhotoPost.statusCode} (Expected: 403)`);
  if (workerPhotoPost.statusCode !== 403) {
    console.error('❌ Failed: Worker was allowed to upload progress photos.');
    process.exit(1);
  }
  console.log('✅ Passed. Worker progress photo logging blocked.\n');

  console.log('--- All Document Upload System Integration Tests Passed Successfully! ---');
  process.exit(0);
}

runTests().catch(err => {
  console.error('Test suite failed with error:', err);
  process.exit(1);
});
