const express = require('express');
const { pool } = require('../config/db');
const { authenticateToken, authorizeRoles } = require('../middleware/auth');
const { logAction } = require('../utils/auditLogger');

const router = express.Router();

// GET /api/projects - Protected
router.get('/', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM projects ORDER BY id DESC');
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching projects:', error.message);
    res.status(500).json({ error: 'Internal server error fetching projects.' });
  }
});

// POST /api/projects - Protected: Admin only
router.post('/', authenticateToken, authorizeRoles('admin'), async (req, res) => {
  const { name, description, contract_value, status, start_date, end_date } = req.body;

  if (!name) {
    return res.status(400).json({ error: 'Missing required field: name.' });
  }

  const validStatuses = ['planning', 'in_progress', 'completed', 'paused'];
  const projStatus = status || 'planning';
  if (!validStatuses.includes(projStatus)) {
    return res.status(400).json({ error: `Invalid status. Valid values: ${validStatuses.join(', ')}` });
  }

  try {
    const result = await pool.query(
      `INSERT INTO projects (name, description, contract_value, status, start_date, end_date)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [name, description || null, parseFloat(contract_value) || 0, projStatus, start_date || null, end_date || null]
    );
    const project = result.rows[0];

    await logAction({
      userId: req.user.id,
      action: 'PROJECT_CREATED',
      entity: 'projects',
      entityId: project.id,
      newData: { name, status: projStatus, contract_value },
      description: `Project created: "${name}"`
    });

    res.status(201).json(project);
  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({ error: 'A project with this name already exists.' });
    }
    console.error('Error creating project:', error.message);
    res.status(500).json({ error: 'Internal server error creating project.' });
  }
});

// GET /api/projects/:id - Protected
router.get('/:id', authenticateToken, async (req, res) => {
  const { id } = req.params;
  try {
    const result = await pool.query('SELECT * FROM projects WHERE id = $1', [id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Project not found.' });
    }
    const project = result.rows[0];

    // 1. Fetch direct expenses sum
    const expensesRes = await pool.query(
      'SELECT COALESCE(SUM(amount), 0) as total FROM expenses WHERE project_id = $1',
      [id]
    );
    const directExpenses = parseFloat(expensesRes.rows[0].total);

    // 2. Fetch direct expenses category breakdown
    const breakdownRes = await pool.query(
      'SELECT category, COALESCE(SUM(amount), 0) as total FROM expenses WHERE project_id = $1 GROUP BY category',
      [id]
    );
    const breakdown = {};
    ['fuel', 'food', 'machinery', 'rent', 'misc'].forEach(cat => { breakdown[cat] = 0; });
    breakdownRes.rows.forEach(row => {
      breakdown[row.category] = parseFloat(row.total);
    });

    // 3. Fetch material consumption cost
    const materialsRes = await pool.query(
      "SELECT COALESCE(SUM(cost), 0) as total FROM material_logs WHERE project_id = $1 AND log_type = 'consumption'",
      [id]
    );
    const materialCosts = parseFloat(materialsRes.rows[0].total);

    // 4. Fetch labor cost based on attendance
    const laborRes = await pool.query(
      `SELECT COALESCE(SUM(
        CASE 
          WHEN a.status = 'present' AND w.wage_type = 'daily_wage' THEN w.wage_rate
          WHEN a.status = 'half_day' AND w.wage_type = 'daily_wage' THEN w.wage_rate * 0.5
          WHEN a.status = 'present' AND w.wage_type = 'monthly_salaried' THEN w.wage_rate / 30.0
          WHEN a.status = 'half_day' AND w.wage_type = 'monthly_salaried' THEN (w.wage_rate / 30.0) * 0.5
          ELSE 0 
        END
      ), 0) as total
      FROM attendance a
      JOIN workers w ON a.worker_id = w.id
      WHERE a.project_id = $1`,
      [id]
    );
    const laborCosts = parseFloat(laborRes.rows[0].total);

    const totalCost = directExpenses + materialCosts + laborCosts;

    // 5. Fetch government billing aggregates
    const billedRes = await pool.query(
      'SELECT COALESCE(SUM(gross_amount), 0) as total FROM bills WHERE project_id = $1',
      [id]
    );
    const totalBilled = parseFloat(billedRes.rows[0].total);

    const receivedRes = await pool.query(
      "SELECT COALESCE(SUM(net_amount_received), 0) as total FROM bills WHERE project_id = $1 AND status = 'paid'",
      [id]
    );
    const totalReceived = parseFloat(receivedRes.rows[0].total);

    // 5b. Fetch detailed material consumption logs
    const materialLogsRes = await pool.query(
      `SELECT 
        ml.id, 
        ml.quantity, 
        ml.cost, 
        ml.logged_at,
        m.name as material_name, 
        m.unit as material_unit,
        u.full_name as logged_by_name
      FROM material_logs ml
      JOIN materials m ON ml.material_id = m.id
      LEFT JOIN users u ON ml.logged_by = u.id
      WHERE ml.project_id = $1 AND ml.log_type = 'consumption'
      ORDER BY ml.logged_at DESC, ml.id DESC`,
      [id]
    );
    const materialLogs = materialLogsRes.rows;

    res.json({
      ...project,
      costs: {
        direct_expenses: directExpenses,
        material_costs: materialCosts,
        labor_costs: laborCosts,
        total_cost: totalCost,
        remaining_budget: parseFloat(project.contract_value) - totalCost,
        expense_breakdown: breakdown
      },
      billing: {
        total_billed: totalBilled,
        total_received: totalReceived
      },
      material_logs: materialLogs
    });

  } catch (error) {
    console.error('Error fetching project detail:', error.message);
    res.status(500).json({ error: 'Internal server error fetching project detail.' });
  }
});

// GET /api/projects/:id/workers - Protected: Get all workers assigned to a project
router.get('/:id/workers', authenticateToken, async (req, res) => {
  const { id } = req.params;
  try {
    // Get all workers currently assigned to this project (inferred from latest attendance)
    const query = `
      SELECT DISTINCT w.*,
        (
          SELECT a.date FROM attendance a
          WHERE a.worker_id = w.id AND a.project_id = $1
          ORDER BY a.date DESC LIMIT 1
        ) AS last_attendance_date
      FROM workers w
      WHERE w.id IN (
        SELECT DISTINCT worker_id FROM attendance
        WHERE project_id = $1
      )
      ORDER BY w.id ASC
    `;
    const result = await pool.query(query, [id]);
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching project workers:', error.message);
    res.status(500).json({ error: 'Internal server error fetching project workers.' });
  }
});

// PUT /api/projects/:id - Protected: Admin only
router.put('/:id', authenticateToken, authorizeRoles('admin'), async (req, res) => {
  const { id } = req.params;
  const { name, description, contract_value, status, start_date, end_date, contract_url } = req.body;
  try {
    const projCheck = await pool.query('SELECT * FROM projects WHERE id = $1', [id]);
    if (projCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Project not found.' });
    }
    const oldValues = projCheck.rows[0];
    
    const setClauses = [];
    const params = [];
    let idx = 1;

    const fields = { name, description, contract_value, status, start_date, end_date, contract_url };
    for (const [key, val] of Object.entries(fields)) {
      if (val !== undefined) {
        setClauses.push(`${key} = $${idx}`);
        params.push(val);
        idx++;
      }
    }

    if (setClauses.length === 0) {
      return res.status(400).json({ error: 'No fields to update.' });
    }

    params.push(id);
    const updateQuery = `
      UPDATE projects 
      SET ${setClauses.join(', ')} 
      WHERE id = $${idx}
      RETURNING *
    `;
    const result = await pool.query(updateQuery, params);
    const newProject = result.rows[0];
    
    await logAction({
      userId: req.user.id,
      action: 'PROJECT_UPDATED',
      entity: 'projects',
      entityId: parseInt(id),
      oldData: oldValues,
      newData: newProject,
      description: `Project ID ${id} updated`
    });
    res.json(newProject);
  } catch (error) {
    console.error('Error updating project:', error.message);
    res.status(500).json({ error: 'Internal server error updating project.' });
  }
});

// GET /api/projects/:id/photos - Protected: Any logged-in user
router.get('/:id/photos', authenticateToken, async (req, res) => {
  const { id } = req.params;
  try {
    const result = await pool.query(
      `SELECT p.*, u.full_name as uploader_name 
       FROM progress_photos p 
       LEFT JOIN users u ON p.uploaded_by = u.id 
       WHERE p.project_id = $1 
       ORDER BY p.id DESC`, 
      [id]
    );
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching progress photos:', error.message);
    res.status(500).json({ error: 'Internal server error fetching progress photos.' });
  }
});

// POST /api/projects/:id/photos - Protected: Admin and Supervisor
router.post('/:id/photos', authenticateToken, authorizeRoles('admin', 'supervisor'), async (req, res) => {
  const { id } = req.params;
  const { photo_url, description } = req.body;
  const userId = req.user.id;

  if (!photo_url) {
    return res.status(400).json({ error: 'Missing required field: photo_url.' });
  }

  try {
    const projCheck = await pool.query('SELECT id FROM projects WHERE id = $1', [id]);
    if (projCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Project not found.' });
    }

    const result = await pool.query(
      `INSERT INTO progress_photos (project_id, photo_url, description, uploaded_by) 
       VALUES ($1, $2, $3, $4) 
       RETURNING *`,
      [id, photo_url, description || null, userId]
    );
    const photo = result.rows[0];
    await logAction({
      userId,
      action: 'PROGRESS_PHOTO_UPLOADED',
      entity: 'progress_photos',
      entityId: photo.id,
      newData: { project_id: id, photo_url },
      description: `Progress photo uploaded for project ID ${id}`
    });
    res.status(201).json(photo);
  } catch (error) {
    console.error('Error logging progress photo:', error.message);
    res.status(500).json({ error: 'Internal server error logging progress photo.' });
  }
});

// POST /api/projects/:id/assign-workers - Protected: Admin only
// Creates attendance entries (status='present') for today if not already existing,
// effectively linking workers to this project.
router.post('/:id/assign-workers', authenticateToken, authorizeRoles('admin'), async (req, res) => {
  const { id } = req.params;
  const { worker_ids, date } = req.body;

  if (!Array.isArray(worker_ids) || worker_ids.length === 0) {
    return res.status(400).json({ error: 'worker_ids must be a non-empty array.' });
  }

  const assignDate = date || new Date().toISOString().split('T')[0];

  try {
    // Verify project exists
    const projCheck = await pool.query('SELECT id, name FROM projects WHERE id = $1', [id]);
    if (projCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Project not found.' });
    }
    const project = projCheck.rows[0];

    const results = { assigned: [], skipped: [], errors: [] };

    for (const workerId of worker_ids) {
      try {
        // Check if worker exists and is active
        const workerCheck = await pool.query('SELECT id, full_name FROM workers WHERE id = $1', [workerId]);
        if (workerCheck.rows.length === 0) {
          results.errors.push({ worker_id: workerId, reason: 'Worker not found.' });
          continue;
        }

        // Try inserting attendance record; skip if one already exists for that date
        const insertResult = await pool.query(
          `INSERT INTO attendance (worker_id, project_id, date, status, marked_by)
           VALUES ($1, $2, $3, 'present', $4)
           ON CONFLICT (worker_id, date) DO UPDATE
             SET project_id = EXCLUDED.project_id,
                 status = CASE 
                   WHEN attendance.status = 'absent' THEN 'present'
                   ELSE attendance.status
                 END
           RETURNING id, status, (xmax = 0) AS inserted`,
          [workerId, id, assignDate, req.user.id]
        );

        const wasInserted = insertResult.rows[0]?.inserted;
        if (wasInserted) {
          results.assigned.push({ worker_id: workerId, name: workerCheck.rows[0].full_name });
        } else {
          results.skipped.push({ worker_id: workerId, name: workerCheck.rows[0].full_name, reason: 'Attendance already exists for this date; project updated.' });
        }
      } catch (innerErr) {
        console.error(`Error assigning worker ${workerId}:`, innerErr.message);
        results.errors.push({ worker_id: workerId, reason: innerErr.message });
      }
    }

    await logAction({
      userId: req.user.id,
      action: 'WORKERS_ASSIGNED_TO_PROJECT',
      entity: 'attendance',
      entityId: parseInt(id),
      newData: { project_id: id, worker_ids, date: assignDate, results },
      description: `${results.assigned.length} workers assigned to project "${project.name}" on ${assignDate}`
    });

    res.json({
      success: true,
      message: `${results.assigned.length} worker(s) assigned, ${results.skipped.length} skipped, ${results.errors.length} errors.`,
      results
    });
  } catch (error) {
    console.error('Error assigning workers to project:', error.message);
    res.status(500).json({ error: 'Internal server error assigning workers to project.' });
  }
});

module.exports = router;

// DELETE /api/projects/:id - Protected: Admin only
router.delete('/:id', authenticateToken, authorizeRoles('admin'), async (req, res) => {
  const { id } = req.params;
  try {
    // Check if project exists
    const projCheck = await pool.query('SELECT * FROM projects WHERE id = $1', [id]);
    if (projCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Project not found.' });
    }

    // Check for dependent records that would prevent delete
    const deps = [];
    const attendanceRes = await pool.query('SELECT COUNT(*) as cnt FROM attendance WHERE project_id = $1', [id]);
    if (parseInt(attendanceRes.rows[0].cnt, 10) > 0) deps.push('attendance records');

    const billsRes = await pool.query('SELECT COUNT(*) as cnt FROM bills WHERE project_id = $1', [id]);
    if (parseInt(billsRes.rows[0].cnt, 10) > 0) deps.push('bills');

    const expensesRes = await pool.query('SELECT COUNT(*) as cnt FROM expenses WHERE project_id = $1', [id]);
    if (parseInt(expensesRes.rows[0].cnt, 10) > 0) deps.push('expenses');

    const materialsRes = await pool.query('SELECT COUNT(*) as cnt FROM material_logs WHERE project_id = $1', [id]);
    if (parseInt(materialsRes.rows[0].cnt, 10) > 0) deps.push('material logs');

    const photosRes = await pool.query('SELECT COUNT(*) as cnt FROM progress_photos WHERE project_id = $1', [id]);
    if (parseInt(photosRes.rows[0].cnt, 10) > 0) deps.push('progress photos');

    if (deps.length > 0) {
      return res.status(400).json({ error: `Cannot delete project while dependent records exist: ${deps.join(', ')}.` });
    }

    // Safe to delete
    await pool.query('DELETE FROM projects WHERE id = $1', [id]);

    await logAction({
      userId: req.user.id,
      action: 'PROJECT_DELETED',
      entity: 'projects',
      entityId: parseInt(id, 10),
      description: `Project ID ${id} deleted`
    });

    res.json({ success: true });
  } catch (error) {
    console.error('Error deleting project:', error.message);
    res.status(500).json({ error: 'Internal server error deleting project.' });
  }
});
