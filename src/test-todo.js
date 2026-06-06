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

  console.log('\n--- Starting To-Do Module API Integration Tests ---\n');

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

  // 2. Fetch baseline todo tasks as Supervisor
  console.log('Test case: Supervisor fetches tasks list...');
  const baselineRes = await makeRequest('/api/todo', 'GET', null, {
    'Authorization': `Bearer ${superToken}`
  });
  console.log(`Status: ${baselineRes.statusCode} (Expected: 200)`);
  if (baselineRes.statusCode !== 200) {
    console.error('❌ Failed: Supervisor unable to fetch tasks.');
    process.exit(1);
  }
  console.log(`✅ Passed. Found ${baselineRes.body.length} baseline tasks.\n`);

  // 3. Create a new task as Supervisor
  console.log('Test case: Supervisor creates a new task...');
  const taskTitle = 'Verify GST invoices for highway bypass';
  const createTaskRes = await makeRequest('/api/todo', 'POST', {
    title: taskTitle,
    description: 'Check with finance team and reconcile payments',
    priority: 'high',
    project_id: 1,
    deadline: '2026-06-12'
  }, {
    'Authorization': `Bearer ${superToken}`
  });

  console.log(`Status: ${createTaskRes.statusCode} (Expected: 201)`);
  if (createTaskRes.statusCode === 201 && createTaskRes.body.id) {
    console.log(`✅ Passed. Task created with ID ${createTaskRes.body.id}.`);
  } else {
    console.error('❌ Failed: ', createTaskRes.body);
    process.exit(1);
  }
  const taskId = createTaskRes.body.id;

  // 4. Update task details and status as Supervisor
  console.log(`Test case: Supervisor updates task status to "in_progress" and changes priority...`);
  const updateTaskRes = await makeRequest(`/api/todo/${taskId}`, 'PUT', {
    status: 'in_progress',
    priority: 'critical'
  }, {
    'Authorization': `Bearer ${superToken}`
  });

  console.log(`Status: ${updateTaskRes.statusCode} (Expected: 200)`);
  if (updateTaskRes.statusCode === 200 && updateTaskRes.body.status === 'in_progress' && updateTaskRes.body.priority === 'critical') {
    console.log('✅ Passed. Task successfully updated in DB.');
  } else {
    console.error('❌ Failed: ', updateTaskRes.body);
    process.exit(1);
  }

  // 5. Delete task as Admin
  console.log(`Test case: Admin deletes task ID ${taskId}...`);
  const deleteTaskRes = await makeRequest(`/api/todo/${taskId}`, 'DELETE', null, {
    'Authorization': `Bearer ${adminToken}`
  });

  console.log(`Status: ${deleteTaskRes.statusCode} (Expected: 200)`);
  if (deleteTaskRes.statusCode === 200) {
    console.log('✅ Passed. Task deleted successfully.');
  } else {
    console.error('❌ Failed: ', deleteTaskRes.body);
    process.exit(1);
  }

  // 6. RBAC check: Worker cannot view tasks, create tasks, update tasks or delete tasks
  console.log('Test case: Worker tries to fetch tasks list (should be Forbidden 403)...');
  const workerGetRes = await makeRequest('/api/todo', 'GET', null, {
    'Authorization': `Bearer ${workerToken}`
  });
  console.log(`Status: ${workerGetRes.statusCode} (Expected: 403)`);
  if (workerGetRes.statusCode === 403) {
    console.log('✅ Passed: Worker read access blocked.');
  } else {
    console.error('❌ Failed: Worker was allowed to view tasks.');
    process.exit(1);
  }

  console.log('Test case: Worker tries to create a task (should be Forbidden 403)...');
  const workerPostRes = await makeRequest('/api/todo', 'POST', {
    title: 'Illegal task'
  }, {
    'Authorization': `Bearer ${workerToken}`
  });
  console.log(`Status: ${workerPostRes.statusCode} (Expected: 403)`);
  if (workerPostRes.statusCode === 403) {
    console.log('✅ Passed: Worker task creation blocked.');
  } else {
    console.error('❌ Failed: Worker was allowed to create task.');
    process.exit(1);
  }

  console.log('--- All To-Do Module Integration Tests Passed! ---');
  process.exit(0);
}

runTests().catch(err => {
  console.error('Test suite failed with runtime error:', err);
  process.exit(1);
});
