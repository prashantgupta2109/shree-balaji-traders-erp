const express = require('express');
const { pool } = require('../config/db');
const { authenticateToken, authorizeRoles } = require('../middleware/auth');
const { logAction } = require('../utils/auditLogger');

const router = express.Router();

// GET /api/workers - Protected: Admin and Supervisor only
router.get('/', authenticateToken, authorizeRoles('admin', 'supervisor'), async (req, res) => {
  try {
    // Return workers along with their most recent project (inferred from latest attendance.project_id)
    const query = `
      SELECT w.*,
        (
          SELECT a.project_id FROM attendance a
          WHERE a.worker_id = w.id AND a.project_id IS NOT NULL
          ORDER BY a.date DESC LIMIT 1
        ) AS current_project_id,
        (
          SELECT p.name FROM projects p
          WHERE p.id = (
            SELECT a2.project_id FROM attendance a2
            WHERE a2.worker_id = w.id AND a2.project_id IS NOT NULL
            ORDER BY a2.date DESC LIMIT 1
          )
        ) AS current_project_name
      FROM workers w
      ORDER BY w.id ASC
    `;
    const result = await pool.query(query);
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching workers:', error.message);
    res.status(500).json({ error: 'Internal server error fetching workers.' });
  }
});

// GET /api/workers/:id - Protected: Admin and Supervisor only
router.get('/:id', authenticateToken, authorizeRoles('admin', 'supervisor'), async (req, res) => {
  const { id } = req.params;
  try {
    const query = `
      SELECT w.*,
        (
          SELECT a.project_id FROM attendance a
          WHERE a.worker_id = w.id AND a.project_id IS NOT NULL
          ORDER BY a.date DESC LIMIT 1
        ) AS current_project_id,
        (
          SELECT p.name FROM projects p
          WHERE p.id = (
            SELECT a2.project_id FROM attendance a2
            WHERE a2.worker_id = w.id AND a2.project_id IS NOT NULL
            ORDER BY a2.date DESC LIMIT 1
          )
        ) AS current_project_name
      FROM workers w
      WHERE w.id = $1
      LIMIT 1
    `;
    const result = await pool.query(query, [id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Worker not found.' });
    }
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Error fetching worker details:', error.message);
    res.status(500).json({ error: 'Internal server error fetching worker details.' });
  }
});

// PUT /api/workers/:id - Protected: Admin only
router.put('/:id', authenticateToken, authorizeRoles('admin'), async (req, res) => {
  const { id } = req.params;
  const { full_name, phone, wage_type, wage_rate, status, supporting_docs } = req.body;
  try {
    const workerCheck = await pool.query('SELECT * FROM workers WHERE id = $1', [id]);
    if (workerCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Worker not found.' });
    }
    const oldValues = workerCheck.rows[0];

    const setClauses = [];
    const params = [];
    let idx = 1;

    const fields = { full_name, phone, wage_type, wage_rate, status, supporting_docs };
    for (const [key, val] of Object.entries(fields)) {
      if (val !== undefined) {
        setClauses.push(`${key} = $${idx}`);
        params.push(key === 'supporting_docs' ? JSON.stringify(val) : val);
        idx++;
      }
    }

    if (setClauses.length === 0) {
      return res.status(400).json({ error: 'No fields to update.' });
    }

    params.push(id);
    const updateQuery = `
      UPDATE workers 
      SET ${setClauses.join(', ')} 
      WHERE id = $${idx}
      RETURNING *
    `;
    const result = await pool.query(updateQuery, params);
    const newWorker = result.rows[0];
    
    await logAction({
      userId: req.user.id,
      action: 'WORKER_UPDATED',
      entity: 'workers',
      entityId: parseInt(id),
      oldData: oldValues,
      newData: newWorker,
      description: `Worker ID ${id} updated`
    });
    res.json(newWorker);
  } catch (error) {
    console.error('Error updating worker:', error.message);
    res.status(500).json({ error: 'Internal server error updating worker.' });
  }
});

// POST /api/workers - Protected: Admin only
router.post('/', authenticateToken, authorizeRoles('admin'), async (req, res) => {
  const { full_name, phone, trade, wage_type, daily_wage, monthly_salary, aadhar_number } = req.body;

  if (!full_name || !wage_type) {
    return res.status(400).json({ error: 'Missing required fields: full_name and wage_type.' });
  }

  const validWageTypes = ['daily_wage', 'monthly_salaried'];
  if (!validWageTypes.includes(wage_type)) {
    return res.status(400).json({ error: `Invalid wage_type. Valid: ${validWageTypes.join(', ')}` });
  }

  const wageRate = wage_type === 'daily_wage'
    ? parseFloat(daily_wage) || 0
    : parseFloat(monthly_salary) || 0;

  if (wageRate <= 0) {
    return res.status(400).json({ error: 'Wage rate must be a positive number.' });
  }

  // Auto-generate unique QR token
  const crypto = require('crypto');
  const qrToken = `QR-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;

  try {
    const result = await pool.query(
      `INSERT INTO workers (full_name, phone, wage_type, wage_rate, qr_code_token)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [full_name, phone || null, wage_type, wageRate, qrToken]
    );
    const worker = result.rows[0];

    await logAction({
      userId: req.user.id,
      action: 'WORKER_CREATED',
      entity: 'workers',
      entityId: worker.id,
      newData: { full_name, wage_type, wage_rate: wageRate },
      description: `Worker created: "${full_name}"`
    });

    res.status(201).json(worker);
  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({ error: 'Duplicate value: a worker with these unique details already exists.' });
    }
    console.error('Error creating worker:', error.message);
    res.status(500).json({ error: 'Internal server error creating worker.' });
  }
});

// DELETE /api/workers/:id - Protected: Admin only
router.delete('/:id', authenticateToken, authorizeRoles('admin'), async (req, res) => {
  const { id } = req.params;
  try {
    const workerCheck = await pool.query('SELECT * FROM workers WHERE id = $1', [id]);
    if (workerCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Worker not found.' });
    }

    // Check for dependent records that would prevent delete
    const deps = [];
    // attendance
    const attendanceRes = await pool.query('SELECT COUNT(*) as cnt FROM attendance WHERE worker_id = $1', [id]);
    if (parseInt(attendanceRes.rows[0].cnt, 10) > 0) deps.push('attendance records');

    // payroll / payouts (table may be named payroll)
    try {
      const payrollRes = await pool.query('SELECT COUNT(*) as cnt FROM payroll WHERE worker_id = $1', [id]);
      if (parseInt(payrollRes.rows[0].cnt, 10) > 0) deps.push('payroll records');
    } catch (e) {
      // ignore if table doesn't exist
    }

    if (deps.length > 0) {
      return res.status(400).json({ error: `Cannot delete worker while dependent records exist: ${deps.join(', ')}.` });
    }

    // Safe to delete
    await pool.query('DELETE FROM workers WHERE id = $1', [id]);

    await logAction({
      userId: req.user.id,
      action: 'WORKER_DELETED',
      entity: 'workers',
      entityId: parseInt(id, 10),
      description: `Worker ID ${id} deleted`
    });

    res.json({ success: true });
  } catch (error) {
    console.error('Error deleting worker:', error.message);
    res.status(500).json({ error: 'Internal server error deleting worker.' });
  }
});

module.exports = router;
