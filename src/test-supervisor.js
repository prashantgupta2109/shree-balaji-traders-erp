/**
 * ============================================================
 * SHREE BALAJI TRADERS ERP — Supervisor Integration Tests
 * Step 26: Read-Only Restrictions Verified
 * ============================================================
 *
 * Tests every route from the supervisor's perspective:
 *   ✅ READ operations the supervisor CAN do
 *   ❌ WRITE operations the supervisor CANNOT do (must return 403)
 *   ❌ ADMIN-only views the supervisor CANNOT access (must return 403)
 * ============================================================
 */

const http = require('http');

const BASE = { hostname: '127.0.0.1', port: 5000 };

// ── helpers ──────────────────────────────────────────────────
function req(path, method = 'GET', body = null, token = null) {
  return new Promise((resolve, reject) => {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const payload = body ? JSON.stringify(body) : null;
    if (payload) headers['Content-Length'] = Buffer.byteLength(payload);

    const r = http.request({ ...BASE, path, method, headers }, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(data) }); }
        catch { resolve({ status: res.statusCode, body: data }); }
      });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

let passed = 0, failed = 0, skipped = 0;
const results = [];

function assert(label, condition, got) {
  if (condition) {
    console.log(`  ✅ ${label}`);
    passed++;
    results.push({ label, status: 'PASS' });
  } else {
    console.log(`  ❌ ${label}`);
    if (got !== undefined) {
      const gotStr = typeof got === 'string' ? got.slice(0, 100) : JSON.stringify(got).slice(0, 100);
      console.log(`     Got: ${gotStr}`);
    }
    failed++;
    results.push({ label, status: 'FAIL', got });
  }
}

function skip(label, reason) {
  console.log(`  ⏭  ${label} — SKIPPED (${reason})`);
  skipped++;
  results.push({ label, status: 'SKIP', reason });
}

function section(title) {
  console.log(`\n${'═'.repeat(60)}`);
  console.log(`  ${title}`);
  console.log('═'.repeat(60));
}

function sub(title) {
  console.log(`\n  ── ${title}`);
}

// ── shared state ─────────────────────────────────────────────
let supToken = '', adminToken = '';
let projectId, workerId, todoId, attendanceDate;

// ════════════════════════════════════════════════════════════
async function runTests() {
  console.log('\n🔶 SHREE BALAJI TRADERS — Supervisor Role Tests\n');

  // ── 0. Health ────────────────────────────────────────────────
  section('0. Server Health');
  try {
    const h = await req('/api/health');
    assert('Server is UP', h.status === 200, h.body);
  } catch (e) {
    console.error('  ❌ Server unreachable:', e.message);
    console.error('\n  ⚠  Start the server first: .\\run-dev.ps1\n');
    process.exit(1);
  }

  // ── 1. Auth ──────────────────────────────────────────────────
  section('1. Authentication — Supervisor Login');

  const supLogin = await req('/api/auth/login', 'POST', { username: 'supervisor_test', password: 'password123' });
  assert('Supervisor login → 200 + token', supLogin.status === 200 && !!supLogin.body.token, supLogin.body);
  if (supLogin.body.token) supToken = supLogin.body.token;

  const adminLogin = await req('/api/auth/login', 'POST', { username: 'admin', password: 'password123' });
  if (adminLogin.body.token) adminToken = adminLogin.body.token;

  // Verify /me returns correct role
  const me = await req('/api/auth/me', 'GET', null, supToken);
  assert('/me returns role = supervisor', me.status === 200 && me.body.user?.role === 'supervisor', me.body);
  assert('/me returns supervisor username', me.body.user?.username === 'supervisor_test', me.body);

  // Get a real project & worker ID to use throughout
  const projs = await req('/api/projects', 'GET', null, adminToken);
  if (Array.isArray(projs.body) && projs.body.length > 0) projectId = projs.body[0].id;
  const workers = await req('/api/workers', 'GET', null, adminToken);
  if (Array.isArray(workers.body) && workers.body.length > 0) workerId = workers.body[0].id;
  attendanceDate = new Date().toISOString().split('T')[0];

  // ── 2. Projects ──────────────────────────────────────────────
  section('2. Projects');

  sub('READ — should be allowed');
  const pList = await req('/api/projects', 'GET', null, supToken);
  assert('List projects → 200', pList.status === 200 && Array.isArray(pList.body), pList.body);
  assert('Projects list is not empty', pList.body.length > 0, `count: ${pList.body.length}`);

  if (projectId) {
    const pGet = await req(`/api/projects/${projectId}`, 'GET', null, supToken);
    assert('Get project by ID → 200', pGet.status === 200 && pGet.body.id === projectId, pGet.body);
    assert('Project detail has contract_value', pGet.body.contract_value !== undefined, pGet.body);

    const pPhotos = await req(`/api/projects/${projectId}/photos`, 'GET', null, supToken);
    assert('Get project photos → 200', pPhotos.status === 200 && Array.isArray(pPhotos.body), pPhotos.body);
  }

  sub('WRITE — should be blocked (403)');
  const pCreate = await req('/api/projects', 'POST', { name: 'SUP Project', contract_value: 1000 }, supToken);
  assert('Supervisor CANNOT create project → 403', pCreate.status === 403, pCreate.body);

  if (projectId) {
    const pUpdate = await req(`/api/projects/${projectId}`, 'PUT', { status: 'completed' }, supToken);
    assert('Supervisor CANNOT update project → 403', pUpdate.status === 403, pUpdate.body);
  }

  // ── 3. Workers ───────────────────────────────────────────────
  section('3. Workers');

  sub('READ — should be allowed');
  const wList = await req('/api/workers', 'GET', null, supToken);
  assert('List workers → 200', wList.status === 200 && Array.isArray(wList.body), wList.body);

  if (workerId) {
    const wGet = await req(`/api/workers/${workerId}`, 'GET', null, supToken);
    assert('Get worker by ID → 200', wGet.status === 200, wGet.body);
    assert('Worker detail has full_name', !!wGet.body.full_name, wGet.body);
    assert('Worker detail has qr_code_token', !!wGet.body.qr_code_token, wGet.body);
  }

  sub('WRITE — should be blocked (403)');
  const wCreate = await req('/api/workers', 'POST', {
    full_name: 'SUP Worker', wage_type: 'daily_wage', daily_wage: 500
  }, supToken);
  assert('Supervisor CANNOT create worker → 403', wCreate.status === 403, wCreate.body);

  if (workerId) {
    const wUpdate = await req(`/api/workers/${workerId}`, 'PUT', { wage_rate: 999 }, supToken);
    assert('Supervisor CANNOT update worker → 403', wUpdate.status === 403, wUpdate.body);
  }

  // ── 4. Attendance ────────────────────────────────────────────
  section('4. Attendance');

  sub('READ — should be allowed');
  const attQuery = projectId ? `?project_id=${projectId}&date=${attendanceDate}` : '';
  const attList = await req(`/api/attendance${attQuery}`, 'GET', null, supToken);
  assert('List attendance → 200', attList.status === 200 && Array.isArray(attList.body), attList.body);

  sub('WRITE — supervisor CAN submit attendance (admin + supervisor allowed)');
  if (projectId && workerId) {
    const attSubmit = await req('/api/attendance', 'POST', {
      project_id: projectId,
      date: attendanceDate,
      records: [{ worker_id: workerId, status: 'present', hours_worked: 8 }]
    }, supToken);
    assert('Supervisor CAN submit attendance → 200', attSubmit.status === 200, attSubmit.body);
  } else {
    skip('Attendance write test', 'no projectId/workerId available');
  }

  // ── 5. Payroll ───────────────────────────────────────────────
  section('5. Payroll');

  sub('READ — should be allowed');
  const payList = await req('/api/payroll', 'GET', null, supToken);
  assert('List payroll records → 200', payList.status === 200 && Array.isArray(payList.body), payList.body);

  if (workerId) {
    const today = new Date();
    const startDate = `${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,'0')}-01`;
    const endDate = today.toISOString().split('T')[0];
    const payCalc = await req(`/api/payroll/calculate?worker_id=${workerId}&start_date=${startDate}&end_date=${endDate}`, 'GET', null, supToken);
    assert('Calculate payroll estimate → 200', payCalc.status === 200 && typeof payCalc.body === 'object', payCalc.body);
  }

  sub('WRITE — should be blocked (403)');
  if (workerId) {
    const firstOfMonth = `${new Date().getFullYear()}-${String(new Date().getMonth()+1).padStart(2,'0')}-01`;
    const payPayout = await req('/api/payroll', 'POST', {
      worker_id: workerId,
      amount_paid: 5000,
      payout_period_start: firstOfMonth,
      payout_period_end: attendanceDate,
      payment_date: attendanceDate
    }, supToken);
    assert('Supervisor CANNOT issue payout → 403', payPayout.status === 403, payPayout.body);
  } else {
    skip('Payroll write block test', 'no workerId');
  }

  // ── 6. Materials ─────────────────────────────────────────────
  section('6. Materials');

  sub('READ — should be allowed');
  const matList = await req('/api/materials', 'GET', null, supToken);
  assert('List materials → 200', matList.status === 200 && Array.isArray(matList.body), matList.body);

  const matLogs = await req('/api/materials/logs', 'GET', null, supToken);
  assert('List material logs → 200', matLogs.status === 200 && Array.isArray(matLogs.body), matLogs.body);

  sub('WRITE — should be blocked (403)');
  if (matList.body.length > 0) {
    const materialId = matList.body[0].id;

    const matProcure = await req('/api/materials/logs', 'POST', {
      material_id: materialId, log_type: 'procurement', quantity: 10, cost: 500
    }, supToken);
    assert('Supervisor CANNOT log procurement → 403', matProcure.status === 403, matProcure.body);

    const matConsume = await req('/api/materials/logs', 'POST', {
      material_id: materialId, log_type: 'consumption', quantity: 5
    }, supToken);
    assert('Supervisor CANNOT log consumption → 403', matConsume.status === 403, matConsume.body);
  } else {
    skip('Material write block tests', 'no materials in DB');
  }

  // ── 7. Expenses ──────────────────────────────────────────────
  section('7. Expenses');

  sub('READ — should be allowed');
  const expQuery = projectId ? `?project_id=${projectId}` : '';
  const expList = await req(`/api/expenses${expQuery}`, 'GET', null, supToken);
  assert('List expenses → 200', expList.status === 200 && Array.isArray(expList.body), expList.body);

  sub('WRITE — should be blocked (403)');
  if (projectId) {
    const expCreate = await req('/api/expenses', 'POST', {
      project_id: projectId, category: 'fuel', amount: 1000, expense_date: attendanceDate
    }, supToken);
    assert('Supervisor CANNOT create expense → 403', expCreate.status === 403, expCreate.body);
  } else {
    skip('Expense write block test', 'no projectId');
  }

  // ── 8. Billing ───────────────────────────────────────────────
  section('8. Government Billing');

  sub('READ — should be allowed');
  const billQuery = projectId ? `?project_id=${projectId}` : '';
  const billList = await req(`/api/billing${billQuery}`, 'GET', null, supToken);
  assert('List RA bills → 200', billList.status === 200 && Array.isArray(billList.body), billList.body);

  sub('WRITE — should be blocked (403)');
  if (projectId) {
    const billCreate = await req('/api/billing', 'POST', {
      project_id: projectId, bill_number: 'SUP-RA-001', gross_amount: 100000, submitted_date: attendanceDate
    }, supToken);
    assert('Supervisor CANNOT submit RA bill → 403', billCreate.status === 403, billCreate.body);
  } else {
    skip('Billing write block test', 'no projectId');
  }

  // Payment block (need a valid bill ID)
  if (Array.isArray(billList.body) && billList.body.length > 0) {
    const existingBillId = billList.body.find(b => b.status === 'submitted')?.id;
    if (existingBillId) {
      const billPay = await req(`/api/billing/${existingBillId}/payment`, 'POST', {
        net_amount_received: 90000, payment_date: attendanceDate
      }, supToken);
      assert('Supervisor CANNOT record payment → 403', billPay.status === 403, billPay.body);
    } else {
      skip('Billing payment block test', 'no submitted bill found to test against');
    }
  }

  // ── 9. To-Do ─────────────────────────────────────────────────
  section('9. To-Do Tasks');

  sub('READ — should be allowed');
  const todoList = await req('/api/todo', 'GET', null, supToken);
  assert('List tasks → 200', todoList.status === 200 && Array.isArray(todoList.body), todoList.body);

  sub('WRITE — supervisor CAN create and update tasks');
  const todoCreate = await req('/api/todo', 'POST', {
    title: `SUP Task ${Date.now()}`,
    description: 'Created by supervisor test',
    priority: 'medium',
    project_id: projectId || null
  }, supToken);
  assert('Supervisor CAN create task → 201', todoCreate.status === 201, todoCreate.body);
  if (todoCreate.body.id) todoId = todoCreate.body.id;

  if (todoId) {
    const todoUpdate = await req(`/api/todo/${todoId}`, 'PUT', { status: 'in_progress' }, supToken);
    assert('Supervisor CAN update task status → 200', todoUpdate.status === 200, todoUpdate.body);

    const todoUpd2 = await req(`/api/todo/${todoId}`, 'PUT', { priority: 'high' }, supToken);
    assert('Supervisor CAN update task priority → 200', todoUpd2.status === 200, todoUpd2.body);

    // Supervisor can also delete their own tasks
    const todoDel = await req(`/api/todo/${todoId}`, 'DELETE', null, supToken);
    assert('Supervisor CAN delete task → 200', todoDel.status === 200, todoDel.body);
  }

  // ── 10. Dashboard ────────────────────────────────────────────
  section('10. Dashboard');

  sub('READ — should be allowed');
  const dash = await req('/api/dashboard/stats', 'GET', null, supToken);
  assert('Dashboard stats → 200', dash.status === 200 && typeof dash.body === 'object', dash.body);
  assert('Dashboard has data keys', Object.keys(dash.body).length > 0, dash.body);

  const ongoing = await req('/api/dashboard/ongoing-projects', 'GET', null, supToken);
  assert('Ongoing projects → 200', ongoing.status === 200 && Array.isArray(ongoing.body), ongoing.body);

  // ── 11. Document Uploads ─────────────────────────────────────
  section('11. Document Uploads');

  sub('READ — supervisor CAN view uploaded docs');
  if (projectId) {
    const photoList = await req(`/api/projects/${projectId}/photos`, 'GET', null, supToken);
    assert('Project photos → 200', photoList.status === 200 && Array.isArray(photoList.body), photoList.body);
  } else {
    skip('Photo read test', 'no projectId');
  }

  // ── 12. Reports — Admin-Only Gate ────────────────────────────
  section('12. Reports (Admin-Only Gate)');

  sub('BLOCKED — supervisor cannot access financial reports');
  const repFin = await req(`/api/reports/financial/excel?token=${supToken}`, 'GET', null, null);
  assert('Financial report → 403', repFin.status === 403, repFin.body);

  const repAtt = await req(`/api/reports/attendance/excel?token=${supToken}`, 'GET', null, null);
  assert('Attendance report → 403', repAtt.status === 403, repAtt.body);

  const repFinPdf = await req(`/api/reports/financial/pdf?token=${supToken}`, 'GET', null, null);
  assert('Financial PDF report → 403', repFinPdf.status === 403, repFinPdf.body);

  const auditLogs = await req('/api/reports/audit-logs', 'GET', null, supToken);
  assert('Audit logs → 403 (admin only)', auditLogs.status === 403, auditLogs.body);

  // ── 13. Backup System — Admin-Only Gate ──────────────────────
  section('13. Backup System (Admin-Only Gate)');

  const bkStatus = await req('/api/backup/status', 'GET', null, supToken);
  assert('Backup status → 403', bkStatus.status === 403, bkStatus.body);

  const bkList = await req('/api/backup/list', 'GET', null, supToken);
  assert('Backup list → 403', bkList.status === 403, bkList.body);

  const bkCreate = await req('/api/backup/create', 'POST', { label: 'sup-attempt' }, supToken);
  assert('Backup create → 403', bkCreate.status === 403, bkCreate.body);

  const bkDl = await req('/api/backup/download/test.sql', 'GET', null, supToken);
  assert('Backup download → 403', bkDl.status === 403, bkDl.body);

  const bkDel = await req('/api/backup/test.sql', 'DELETE', null, supToken);
  assert('Backup delete → 403', bkDel.status === 403, bkDel.body);

  // ── 14. No-Token Verification ────────────────────────────────
  section('14. Unauthenticated Requests — All Blocked');

  const unauth = [
    '/api/projects', '/api/workers', '/api/materials',
    '/api/attendance', '/api/payroll', '/api/expenses',
    '/api/billing', '/api/todo', '/api/dashboard/stats',
    '/api/backup/status', '/api/reports/audit-logs'
  ];
  for (const path of unauth) {
    const r = await req(path, 'GET', null, null);
    assert(`No token → 401 for ${path}`, r.status === 401, r.body);
  }

  // ── Summary ──────────────────────────────────────────────────
  console.log('\n' + '═'.repeat(60));
  console.log('  TEST RESULTS SUMMARY');
  console.log('═'.repeat(60));
  console.log(`  ✅  Passed  : ${passed}`);
  console.log(`  ❌  Failed  : ${failed}`);
  console.log(`  ⏭   Skipped : ${skipped}`);
  console.log(`  📋  Total   : ${passed + failed + skipped}`);
  console.log('═'.repeat(60));

  if (failed === 0) {
    console.log('\n  🎉 ALL TESTS PASSED — Supervisor read-only restrictions verified.\n');
  } else {
    console.log('\n  ⚠️  Some tests failed:\n');
    results.filter(r => r.status === 'FAIL').forEach(r => {
      console.log(`    • ${r.label}`);
      if (r.got !== undefined) {
        const g = typeof r.got === 'string' ? r.got : JSON.stringify(r.got);
        console.log(`      Got: ${g.slice(0, 100)}`);
      }
    });
    console.log();
  }
}

runTests().catch(err => {
  console.error('\n❌ Unhandled error:', err.message);
  process.exit(1);
});
