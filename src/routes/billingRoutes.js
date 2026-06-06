const express = require('express');
const { pool } = require('../config/db');
const { authenticateToken, authorizeRoles } = require('../middleware/auth');
const { logAction } = require('../utils/auditLogger');

const router = express.Router();

// GET /api/billing - Protected: Admin and Supervisor
router.get('/', authenticateToken, authorizeRoles('admin', 'supervisor'), async (req, res) => {
  const { project_id } = req.query;
  try {
    let query = `
      SELECT 
        b.id, 
        b.project_id,
        b.bill_number, 
        b.gross_amount, 
        b.net_amount_received, 
        b.status, 
        b.submitted_date, 
        b.payment_date, 
        b.transaction_ref,
        b.bill_url,
        p.name as project_name,
        u.full_name as logged_by_name
      FROM bills b
      JOIN projects p ON b.project_id = p.id
      LEFT JOIN users u ON b.logged_by = u.id
    `;
    const params = [];
    
    if (project_id) {
      query += ` WHERE b.project_id = $1`;
      params.push(project_id);
    }
    
    query += ` ORDER BY b.submitted_date DESC, b.id DESC`;
    
    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching bills:', error.message);
    res.status(500).json({ error: 'Internal server error fetching bills.' });
  }
});

// POST /api/billing - Protected: Admin only
router.post('/', authenticateToken, authorizeRoles('admin'), async (req, res) => {
  const { project_id, bill_number, gross_amount, submitted_date, bill_url } = req.body;
  const userId = req.user.id;

  if (!project_id || !bill_number || gross_amount === undefined || !submitted_date) {
    return res.status(400).json({ error: 'Missing required payload fields: project_id, bill_number, gross_amount, and submitted_date.' });
  }

  const parsedAmount = parseFloat(gross_amount);
  if (isNaN(parsedAmount) || parsedAmount <= 0) {
    return res.status(400).json({ error: 'Gross amount must be a positive number.' });
  }

  try {
    // Check if project exists
    const projCheck = await pool.query('SELECT id FROM projects WHERE id = $1', [project_id]);
    if (projCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Project not found.' });
    }

    const insertQuery = `
      INSERT INTO bills (
        project_id, 
        bill_number, 
        gross_amount, 
        status,
        submitted_date, 
        bill_url,
        logged_by
      ) VALUES ($1, $2, $3, 'submitted', $4, $5, $6)
      RETURNING *
    `;

    const result = await pool.query(insertQuery, [
      project_id,
      bill_number,
      parsedAmount,
      submitted_date,
      bill_url || null,
      userId
    ]);

    // Audit log
    await logAction({
      userId,
      action: 'BILL_CREATED',
      entity: 'bills',
      entityId: result.rows[0].id,
      newData: { project_id, bill_number, gross_amount: parsedAmount, submitted_date },
      description: `Bill ${bill_number} submitted for project ID ${project_id}, amount ₹${parsedAmount}`
    });

    res.status(201).json(result.rows[0]);
  } catch (error) {
    console.error('Error creating government bill:', error.message);
    res.status(500).json({ error: 'Internal server error creating government bill.' });
  }
});

// POST /api/billing/:id/payment - Protected: Admin only
router.post('/:id/payment', authenticateToken, authorizeRoles('admin'), async (req, res) => {
  const { id } = req.params;
  const { net_amount_received, payment_date, transaction_ref } = req.body;

  if (net_amount_received === undefined || !payment_date) {
    return res.status(400).json({ error: 'Missing required payload fields: net_amount_received and payment_date.' });
  }

  const parsedNet = parseFloat(net_amount_received);
  if (isNaN(parsedNet) || parsedNet < 0) {
    return res.status(400).json({ error: 'Net amount received must be a non-negative number.' });
  }

  try {
    // Fetch bill details
    const billCheck = await pool.query('SELECT id, gross_amount FROM bills WHERE id = $1', [id]);
    if (billCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Bill not found.' });
    }

    const updateQuery = `
      UPDATE bills 
      SET 
        net_amount_received = $1,
        status = 'paid',
        payment_date = $2,
        transaction_ref = $3
      WHERE id = $4
      RETURNING *
    `;

    const result = await pool.query(updateQuery, [
      parsedNet,
      payment_date,
      transaction_ref || null,
      id
    ]);

    // Audit log
    await logAction({
      userId: req.user.id,
      action: 'BILL_PAYMENT_RECEIVED',
      entity: 'bills',
      entityId: parseInt(id),
      oldData: { status: 'submitted', net_amount_received: null },
      newData: { status: 'paid', net_amount_received: parsedNet, payment_date, transaction_ref },
      description: `Payment recorded for bill ID ${id}: ₹${parsedNet} received`
    });

    res.json(result.rows[0]);
  } catch (error) {
    console.error('Error logging bill payment:', error.message);
    res.status(500).json({ error: 'Internal server error logging bill payment.' });
  }
});

module.exports = router;
