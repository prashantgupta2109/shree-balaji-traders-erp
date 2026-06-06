const express = require('express');
const { pool } = require('../config/db');
const { authenticateToken, authorizeRoles } = require('../middleware/auth');
const { logAction } = require('../utils/auditLogger');

const router = express.Router();

// GET /api/expenses - Protected: Admin and Supervisor
router.get('/', authenticateToken, authorizeRoles('admin', 'supervisor'), async (req, res) => {
  const { project_id } = req.query;
  try {
    let query = `
      SELECT 
        e.id, 
        e.category, 
        e.amount, 
        e.description, 
        e.receipt_url, 
        e.expense_date, 
        p.name as project_name,
        u.full_name as logged_by_name
      FROM expenses e
      JOIN projects p ON e.project_id = p.id
      LEFT JOIN users u ON e.logged_by = u.id
    `;
    const params = [];
    
    if (project_id) {
      query += ` WHERE e.project_id = $1`;
      params.push(project_id);
    }
    
    query += ` ORDER BY e.expense_date DESC, e.id DESC`;
    
    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching expenses:', error.message);
    res.status(500).json({ error: 'Internal server error fetching expenses.' });
  }
});

// POST /api/expenses - Protected: Admin only
router.post('/', authenticateToken, authorizeRoles('admin'), async (req, res) => {
  const { project_id, category, amount, description, receipt_url, expense_date } = req.body;
  const userId = req.user.id;

  if (!project_id || !category || amount === undefined || !expense_date) {
    return res.status(400).json({ error: 'Missing required payload fields: project_id, category, amount, and expense_date.' });
  }

  const parsedAmount = parseFloat(amount);
  if (isNaN(parsedAmount) || parsedAmount <= 0) {
    return res.status(400).json({ error: 'Amount must be a positive number.' });
  }

  const validCategories = ['fuel', 'food', 'machinery', 'rent', 'misc'];
  if (!validCategories.includes(category)) {
    return res.status(400).json({ error: `Invalid category. Valid options are: ${validCategories.join(', ')}` });
  }

  try {
    // Check if project exists
    const projCheck = await pool.query('SELECT id FROM projects WHERE id = $1', [project_id]);
    if (projCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Project not found.' });
    }

    const insertQuery = `
      INSERT INTO expenses (
        project_id, 
        category, 
        amount, 
        description, 
        receipt_url, 
        expense_date, 
        logged_by
      ) VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING *
    `;

    const result = await pool.query(insertQuery, [
      project_id,
      category,
      parsedAmount,
      description || null,
      receipt_url || null,
      expense_date,
      userId
    ]);

    // Audit log
    await logAction({
      userId,
      action: 'EXPENSE_CREATED',
      entity: 'expenses',
      entityId: result.rows[0].id,
      newData: { project_id, category, amount: parsedAmount, expense_date, description },
      description: `Expense logged: ${category} ₹${parsedAmount} for project ID ${project_id}`
    });

    res.status(201).json(result.rows[0]);
  } catch (error) {
    console.error('Error logging expense:', error.message);
    res.status(500).json({ error: 'Internal server error logging expense.' });
  }
});

module.exports = router;
