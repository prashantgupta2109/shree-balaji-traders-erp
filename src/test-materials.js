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

  console.log('\n--- Starting Materials & Inventory API Integration Tests ---\n');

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

  // 2. Fetch materials list
  console.log('Test case: Fetch materials list as Supervisor (should succeed)...');
  const materialsRes = await makeRequest('/api/materials', 'GET', null, {
    'Authorization': `Bearer ${superToken}`
  });
  console.log(`Status: ${materialsRes.statusCode} (Expected: 200)`);
  if (materialsRes.statusCode === 200 && Array.isArray(materialsRes.body)) {
    console.log(`✅ Passed. Found ${materialsRes.body.length} materials.\n`);
  } else {
    console.error('❌ Failed: Unable to fetch materials.');
    process.exit(1);
  }

  // Find target material: 'Ultratech Cement'
  const targetMaterial = materialsRes.body.find(m => m.name === 'Ultratech Cement');
  if (!targetMaterial) {
    console.error('❌ Failed: Seed material "Ultratech Cement" not found. Seed the database first.');
    process.exit(1);
  }
  const materialId = targetMaterial.id;
  const initialStock = parseFloat(targetMaterial.current_stock);
  console.log(`Target: "Ultratech Cement" (ID: ${materialId}) with current stock: ${initialStock} bags.\n`);

  // 3. Admin Logs Procurement (should succeed)
  const procurementQty = 50.00;
  console.log(`Test case: Admin logs procurement of ${procurementQty} bags of Cement...`);
  const procRes = await makeRequest('/api/materials/logs', 'POST', {
    material_id: materialId,
    log_type: 'procurement',
    quantity: procurementQty,
    cost: 22500.00,
    supplier: 'ACC Cement Suppliers'
  }, {
    'Authorization': `Bearer ${adminToken}`
  });
  
  console.log(`Status: ${procRes.statusCode} (Expected: 201)`);
  if (procRes.statusCode === 201) {
    console.log('✅ Passed. Procurement logged in database ledger.\n');
  } else {
    console.error('❌ Failed: ', procRes.body);
    process.exit(1);
  }

  // Verify stock increased
  console.log('Checking stock level after procurement...');
  const checkProcStockRes = await makeRequest('/api/materials', 'GET', null, {
    'Authorization': `Bearer ${adminToken}`
  });
  const updatedMaterial1 = checkProcStockRes.body.find(m => m.id === materialId);
  const stockAfterProc = parseFloat(updatedMaterial1.current_stock);
  console.log(`Stock: ${stockAfterProc} (Expected: ${initialStock + procurementQty})`);
  if (stockAfterProc === initialStock + procurementQty) {
    console.log('✅ Passed: Stock increased successfully.\n');
  } else {
    console.error('❌ Failed: Stock discrepancy detected.');
    process.exit(1);
  }

  // 4. Admin Logs Consumption (should succeed)
  const consumptionQty = 20.00;
  console.log(`Test case: Admin logs consumption of ${consumptionQty} bags of Cement...`);
  const consRes = await makeRequest('/api/materials/logs', 'POST', {
    material_id: materialId,
    log_type: 'consumption',
    quantity: consumptionQty,
    project_id: 1 // Govt. Highway Bypass
  }, {
    'Authorization': `Bearer ${adminToken}`
  });
  
  console.log(`Status: ${consRes.statusCode} (Expected: 201)`);
  if (consRes.statusCode === 201) {
    console.log('✅ Passed. Consumption logged in database ledger.\n');
  } else {
    console.error('❌ Failed: ', consRes.body);
    process.exit(1);
  }

  // Verify stock decreased
  console.log('Checking stock level after consumption...');
  const checkConsStockRes = await makeRequest('/api/materials', 'GET', null, {
    'Authorization': `Bearer ${adminToken}`
  });
  const updatedMaterial2 = checkConsStockRes.body.find(m => m.id === materialId);
  const stockAfterCons = parseFloat(updatedMaterial2.current_stock);
  console.log(`Stock: ${stockAfterCons} (Expected: ${stockAfterProc - consumptionQty})`);
  if (stockAfterCons === stockAfterProc - consumptionQty) {
    console.log('✅ Passed: Stock decreased successfully.\n');
  } else {
    console.error('❌ Failed: Stock discrepancy detected.');
    process.exit(1);
  }

  // 5. Overdraft Consumption (should be rejected)
  const overdraftQty = stockAfterCons + 100.00;
  console.log(`Test case: Overdraft consumption of ${overdraftQty} bags of Cement (Exceeds stock of ${stockAfterCons})...`);
  const overdraftRes = await makeRequest('/api/materials/logs', 'POST', {
    material_id: materialId,
    log_type: 'consumption',
    quantity: overdraftQty,
    project_id: 1
  }, {
    'Authorization': `Bearer ${adminToken}`
  });
  
  console.log(`Status: ${overdraftRes.statusCode} (Expected: 400)`);
  console.log(`Error Message:`, overdraftRes.body.error);
  if (overdraftRes.statusCode === 400 && overdraftRes.body.error.includes('Insufficient stock')) {
    console.log('✅ Passed: Overdraft transaction successfully blocked.\n');
  } else {
    console.error('❌ Failed: Transaction was not blocked or returned incorrect status.');
    process.exit(1);
  }

  // 6. RBAC Role restricts: Supervisor cannot write logs (should be 403 Forbidden)
  console.log('Test case: Supervisor tries to log a transaction (should be Forbidden 403)...');
  const superLogRes = await makeRequest('/api/materials/logs', 'POST', {
    material_id: materialId,
    log_type: 'procurement',
    quantity: 10.00
  }, {
    'Authorization': `Bearer ${superToken}`
  });
  console.log(`Status: ${superLogRes.statusCode} (Expected: 403)`);
  if (superLogRes.statusCode === 403) {
    console.log('✅ Passed: Supervisor log block functions correctly.\n');
  } else {
    console.error('❌ Failed: Supervisor was allowed to write log.');
    process.exit(1);
  }

  // 7. RBAC Role restricts: Worker cannot write logs or read materials
  console.log('Test case: Worker tries to log a transaction (should be Forbidden 403)...');
  const workerLogRes = await makeRequest('/api/materials/logs', 'POST', {
    material_id: materialId,
    log_type: 'procurement',
    quantity: 10.00
  }, {
    'Authorization': `Bearer ${workerToken}`
  });
  console.log(`Status: ${workerLogRes.statusCode} (Expected: 403)`);
  if (workerLogRes.statusCode === 403) {
    console.log('✅ Passed: Worker log block functions correctly.\n');
  } else {
    console.error('❌ Failed: Worker was allowed to write log.');
    process.exit(1);
  }

  console.log('Test case: Worker tries to read materials list (should be Forbidden 403)...');
  const workerReadRes = await makeRequest('/api/materials', 'GET', null, {
    'Authorization': `Bearer ${workerToken}`
  });
  console.log(`Status: ${workerReadRes.statusCode} (Expected: 403)`);
  if (workerReadRes.statusCode === 403) {
    console.log('✅ Passed: Worker read block functions correctly.\n');
  } else {
    console.error('❌ Failed: Worker was allowed to read materials.');
    process.exit(1);
  }

  console.log('--- All Materials & Inventory Integration Tests Passed! ---');
  process.exit(0);
}

runTests().catch(err => {
  console.error('Test suite failed with runtime error:', err);
  process.exit(1);
});
