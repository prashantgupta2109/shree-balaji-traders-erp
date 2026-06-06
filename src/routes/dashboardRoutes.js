const express = require('express');
const { pool } = require('../config/db');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();

// GET /api/dashboard/stats - Protected
router.get('/stats', authenticateToken, async (req, res) => {
  try {
    // 1. Count of active projects ('in_progress' or 'planning')
    const activeProjectsRes = await pool.query(
      "SELECT COUNT(*) FROM projects WHERE status IN ('in_progress', 'planning')"
    );
    const activeProjectsCount = parseInt(activeProjectsRes.rows[0].count, 10);

    // 2. Count of active workers ('active' status)
    const activeWorkersRes = await pool.query(
      "SELECT COUNT(*) FROM workers WHERE status = 'active'"
    );
    const activeWorkersCount = parseInt(activeWorkersRes.rows[0].count, 10);

    // 3. Count of low stock materials (current_stock <= alert_threshold)
    const lowStockRes = await pool.query(
      "SELECT COUNT(*) FROM materials WHERE current_stock <= alert_threshold"
    );
    const lowStockCount = parseInt(lowStockRes.rows[0].count, 10);

    // 4. Monthly expenses sum (expenses in the current calendar month)
    const monthlyExpensesRes = await pool.query(
      `SELECT COALESCE(SUM(amount), 0) as total_expenses 
       FROM expenses 
       WHERE date_trunc('month', expense_date) = date_trunc('month', CURRENT_DATE)`
    );
    const totalExpenses = parseFloat(monthlyExpensesRes.rows[0].total_expenses);

    res.json({
      activeProjects: activeProjectsCount,
      activeWorkers: activeWorkersCount,
      lowStockMaterials: lowStockCount,
      monthlyExpenses: totalExpenses
    });

  } catch (error) {
    console.error('Error fetching dashboard stats:', error.message);
    res.status(500).json({ error: 'Internal server error fetching dashboard stats.' });
  }
});

// GET /api/dashboard/ongoing-projects - Protected
router.get('/ongoing-projects', authenticateToken, async (req, res) => {
  try {
    const projectsRes = await pool.query(
      `SELECT id, name, contract_value, status 
       FROM projects 
       WHERE status = 'in_progress' 
       ORDER BY id DESC 
       LIMIT 5`
    );
    res.json(projectsRes.rows);
  } catch (error) {
    console.error('Error fetching ongoing projects:', error.message);
    res.status(500).json({ error: 'Internal server error fetching ongoing projects.' });
  }
});

module.exports = router;
