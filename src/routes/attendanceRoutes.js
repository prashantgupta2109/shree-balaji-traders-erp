const express = require('express');
const { pool } = require('../config/db');
const { authenticateToken, authorizeRoles } = require('../middleware/auth');
const { logAction } = require('../utils/auditLogger');

const router = express.Router();

// GET /api/attendance - Protected: Admin and Supervisor
router.get('/', authenticateToken, authorizeRoles('admin', 'supervisor'), async (req, res) => {
  const { date, project_id } = req.query;
  let query = `
    SELECT 
      a.id,
      a.date,
      a.status,
      a.created_at,
      w.id as worker_id,
      w.full_name as worker_name,
      p.id as project_id,
      p.name as project_name,
      u.full_name as marked_by_name
    FROM attendance a
    JOIN workers w ON a.worker_id = w.id
    LEFT JOIN projects p ON a.project_id = p.id
    LEFT JOIN users u ON a.marked_by = u.id
  `;
  
  const values = [];
  const conditions = [];

  if (date) {
    values.push(date);
    conditions.push(`a.date = $${values.length}`);
  }

  if (project_id) {
    values.push(project_id);
    conditions.push(`a.project_id = $${values.length}`);
  }

  if (conditions.length > 0) {
    query += ' WHERE ' + conditions.join(' AND ');
  }

  query += ' ORDER BY a.date DESC, a.id DESC LIMIT 100';

  try {
    const result = await pool.query(query, values);
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching attendance:', error.message);
    res.status(500).json({ error: 'Internal server error fetching attendance.' });
  }
});

// POST /api/attendance - Protected: Admin and Supervisor
// Body: { project_id, date, records: [{ worker_id, status }] }
router.post('/', authenticateToken, authorizeRoles('admin', 'supervisor'), async (req, res) => {
  const { project_id, date, records } = req.body;
  const userId = req.user.id;

  if (!date || !records || !Array.isArray(records) || records.length === 0) {
    return res.status(400).json({ error: 'Missing required fields: date, and a records array.' });
  }

  // Validate status values
  const validStatuses = ['present', 'absent', 'half_day'];
  for (const record of records) {
    if (!record.worker_id || !validStatuses.includes(record.status)) {
      return res.status(400).json({ 
        error: `Invalid worker_id or status value. Valid statuses are: ${validStatuses.join(', ')}` 
      });
    }
  }

  try {
    // Start database client from pool to run multiple queries in a transaction
    const client = await pool.connect();
    
    try {
      await client.query('BEGIN');
      
      const upsertQuery = `
        INSERT INTO attendance (worker_id, project_id, date, status, marked_by)
        VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (worker_id, date)
        DO UPDATE SET 
          status = EXCLUDED.status, 
          project_id = EXCLUDED.project_id, 
          marked_by = EXCLUDED.marked_by
      `;

      for (const record of records) {
        await client.query(upsertQuery, [
          record.worker_id,
          project_id || null,
          date,
          record.status,
          userId
        ]);
      }

      await client.query('COMMIT');
      
      await logAction({
        userId,
        action: 'ATTENDANCE_SUBMITTED',
        entity: 'attendance',
        entityId: null,
        newData: { date, project_id: project_id || null, record_count: records.length },
        description: `Attendance sheet submitted for ${date}, ${records.length} records`
      });
      
      res.json({ message: 'Attendance sheet submitted successfully.' });
    } catch (transactionErr) {
      await client.query('ROLLBACK');
      throw transactionErr;
    } finally {
      client.release();
    }
  } catch (error) {
    console.error('Error saving attendance:', error.message);
    res.status(500).json({ error: 'Internal server error saving attendance records.' });
  }
});

module.exports = router;
