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

  console.log('\n--- Starting Expenses & Project Cost API Integration Tests ---\n');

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

  // 2. Fetch expenses list as Supervisor (should succeed)
  console.log('Test case: Fetch expenses ledger as Supervisor...');
  const expensesRes = await makeRequest('/api/expenses', 'GET', null, {
    'Authorization': `Bearer ${superToken}`
  });
  console.log(`Status: ${expensesRes.statusCode} (Expected: 200)`);
  if (expensesRes.statusCode === 200 && Array.isArray(expensesRes.body)) {
    console.log(`✅ Passed. Found ${expensesRes.body.length} logged expenses.\n`);
  } else {
    console.error('❌ Failed: Unable to fetch expenses ledger.');
    process.exit(1);
  }

  // 3. Fetch baseline project details for ID 1
  console.log('Test case: Fetch baseline project details for ID 1 (Highway Bypass)...');
  const projectBaselineRes = await makeRequest('/api/projects/1', 'GET', null, {
    'Authorization': `Bearer ${adminToken}`
  });
  console.log(`Status: ${projectBaselineRes.statusCode} (Expected: 200)`);
  if (projectBaselineRes.statusCode !== 200) {
    console.error('❌ Failed: Unable to fetch baseline project info.');
    process.exit(1);
  }
  const baselineCosts = projectBaselineRes.body.costs;
  console.log('Baseline Project Cost breakdown:', baselineCosts);
  console.log(`Baseline direct expenses: ₹${baselineCosts.direct_expenses}`);
  console.log(`Baseline material costs: ₹${baselineCosts.material_costs}`);
  console.log(`Baseline labor costs: ₹${baselineCosts.labor_costs}`);
  console.log(`Baseline total cost: ₹${baselineCosts.total_cost}\n`);

  // 4. Log a new operational expense as Admin (should succeed)
  const expenseAmount = 12500.00;
  console.log(`Test case: Admin logs new operational expense (Rent, ₹${expenseAmount}) for Project ID 1...`);
  const logExpenseRes = await makeRequest('/api/expenses', 'POST', {
    project_id: 1,
    category: 'rent',
    amount: expenseAmount,
    description: 'Container office lease payment',
    expense_date: '2026-06-06',
    receipt_url: 'http://example.com/receipts/highway-rent-06.pdf'
  }, {
    'Authorization': `Bearer ${adminToken}`
  });

  console.log(`Status: ${logExpenseRes.statusCode} (Expected: 201)`);
  if (logExpenseRes.statusCode === 201) {
    console.log('✅ Passed. Expense successfully registered in DB.\n');
  } else {
    console.error('❌ Failed: ', logExpenseRes.body);
    process.exit(1);
  }

  // 5. Fetch project details again and verify updated calculations
  console.log('Test case: Fetch project details again to check updated cost aggregates...');
  const projectUpdatedRes = await makeRequest('/api/projects/1', 'GET', null, {
    'Authorization': `Bearer ${adminToken}`
  });
  const updatedCosts = projectUpdatedRes.body.costs;
  console.log('Updated Project Cost breakdown:', updatedCosts);
  console.log(`Updated direct expenses: ₹${updatedCosts.direct_expenses} (Expected: ₹${baselineCosts.direct_expenses + expenseAmount})`);
  console.log(`Updated total cost: ₹${updatedCosts.total_cost} (Expected: ₹${baselineCosts.total_cost + expenseAmount})`);

  if (
    updatedCosts.direct_expenses === baselineCosts.direct_expenses + expenseAmount &&
    updatedCosts.total_cost === baselineCosts.total_cost + expenseAmount
  ) {
    console.log('✅ Passed: Project cost aggregation is correct.\n');
  } else {
    console.error('❌ Failed: Discrepancy in cost calculations.');
    process.exit(1);
  }

  // 6. RBAC Restricts: Supervisor cannot write expenses (should return 403)
  console.log('Test case: Supervisor tries to log an expense (should be Forbidden 403)...');
  const superPostRes = await makeRequest('/api/expenses', 'POST', {
    project_id: 1,
    category: 'food',
    amount: 150.00,
    expense_date: '2026-06-06'
  }, {
    'Authorization': `Bearer ${superToken}`
  });
  console.log(`Status: ${superPostRes.statusCode} (Expected: 403)`);
  if (superPostRes.statusCode === 403) {
    console.log('✅ Passed: Supervisor logging blocked.\n');
  } else {
    console.error('❌ Failed: Supervisor was allowed to write expense.');
    process.exit(1);
  }

  // 7. RBAC Restricts: Worker cannot read or write expenses (should return 403)
  console.log('Test case: Worker tries to log an expense (should be Forbidden 403)...');
  const workerPostRes = await makeRequest('/api/expenses', 'POST', {
    project_id: 1,
    category: 'food',
    amount: 150.00,
    expense_date: '2026-06-06'
  }, {
    'Authorization': `Bearer ${workerToken}`
  });
  console.log(`Status: ${workerPostRes.statusCode} (Expected: 403)`);
  if (workerPostRes.statusCode === 403) {
    console.log('✅ Passed: Worker logging blocked.\n');
  } else {
    console.error('❌ Failed: Worker was allowed to write expense.');
    process.exit(1);
  }

  console.log('Test case: Worker tries to read expenses (should be Forbidden 403)...');
  const workerReadRes = await makeRequest('/api/expenses', 'GET', null, {
    'Authorization': `Bearer ${workerToken}`
  });
  console.log(`Status: ${workerReadRes.statusCode} (Expected: 403)`);
  if (workerReadRes.statusCode === 403) {
    console.log('✅ Passed: Worker read access blocked.\n');
  } else {
    console.error('❌ Failed: Worker was allowed to read expenses.');
    process.exit(1);
  }

  console.log('--- All Expenses & Project Cost Integration Tests Passed! ---');
  process.exit(0);
}

runTests().catch(err => {
  console.error('Test suite failed with runtime error:', err);
  process.exit(1);
});
