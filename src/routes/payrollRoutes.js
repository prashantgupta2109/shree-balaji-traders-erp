const express = require('express');
const { pool } = require('../config/db');
const { authenticateToken, authorizeRoles } = require('../middleware/auth');
const { logAction } = require('../utils/auditLogger');

const router = express.Router();

// GET /api/payroll/calculate - Protected: Admin and Supervisor
router.get('/calculate', authenticateToken, authorizeRoles('admin', 'supervisor'), async (req, res) => {
  const { worker_id, start_date, end_date } = req.query;

  if (!worker_id || !start_date || !end_date) {
    return res.status(400).json({ error: 'Missing required query parameters: worker_id, start_date, and end_date.' });
  }

  try {
    // 1. Fetch worker details
    const workerResult = await pool.query('SELECT full_name, wage_type, wage_rate FROM workers WHERE id = $1', [worker_id]);
    if (workerResult.rows.length === 0) {
      return res.status(404).json({ error: 'Worker not found.' });
    }

    const worker = workerResult.rows[0];
    const wageRate = parseFloat(worker.wage_rate);

    // 2. Fetch attendance counts in the period
    const attendanceResult = await pool.query(
      `SELECT status, COUNT(*) as count 
       FROM attendance 
       WHERE worker_id = $1 AND date BETWEEN $2 AND $3 
       GROUP BY status`,
      [worker_id, start_date, end_date]
    );

    let presentCount = 0;
    let halfDayCount = 0;
    let absentCount = 0;

    attendanceResult.rows.forEach(row => {
      if (row.status === 'present') presentCount = parseInt(row.count, 10);
      else if (row.status === 'half_day') halfDayCount = parseInt(row.count, 10);
      else if (row.status === 'absent') absentCount = parseInt(row.count, 10);
    });

    // 3. Compute calculated amount
    let calculatedAmount = 0;
    if (worker.wage_type === 'daily_wage') {
      calculatedAmount = (presentCount * wageRate) + (halfDayCount * wageRate * 0.5);
    } else if (worker.wage_type === 'monthly_salaried') {
      const start = new Date(start_date);
      const end = new Date(end_date);
      const diffTime = Math.abs(end - start);
      const totalPeriodDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;

      // Proportional deduction for absences
      const absentDaysWeight = absentCount + (halfDayCount * 0.5);
      const activeDaysRatio = Math.max(0, (totalPeriodDays - absentDaysWeight) / totalPeriodDays);
      calculatedAmount = wageRate * activeDaysRatio;
    }

    res.json({
      workerId: parseInt(worker_id, 10),
      fullName: worker.full_name,
      wageType: worker.wage_type,
      wageRate: wageRate,
      startDate: start_date,
      endDate: end_date,
      presentCount,
      halfDayCount,
      absentCount,
      calculatedAmount: parseFloat(calculatedAmount.toFixed(2))
    });

  } catch (error) {
    console.error('Error calculating wages:', error.message);
    res.status(500).json({ error: 'Internal server error calculating wages.' });
  }
});

// GET /api/payroll - Protected: Admin and Supervisor
router.get('/', authenticateToken, authorizeRoles('admin', 'supervisor'), async (req, res) => {
  const { worker_id } = req.query;
  try {
    let query = `
      SELECT p.*, w.full_name as worker_name 
      FROM payroll p 
      JOIN workers w ON p.worker_id = w.id
    `;
    const values = [];

    if (worker_id) {
      query += ' WHERE p.worker_id = $1';
      values.push(worker_id);
    }

    query += ' ORDER BY p.payment_date DESC, p.id DESC';

    const result = await pool.query(query, values);
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching payroll history:', error.message);
    res.status(500).json({ error: 'Internal server error fetching payroll history.' });
  }
});

// POST /api/payroll - Protected: Admin only
router.post('/', authenticateToken, authorizeRoles('admin'), async (req, res) => {
  const { worker_id, payout_period_start, payout_period_end, amount_paid, payment_date, payment_status, notes } = req.body;

  if (!worker_id || !payout_period_start || !payout_period_end || amount_paid === undefined || !payment_date) {
    return res.status(400).json({ error: 'Missing required payload fields: worker_id, payout_period_start, payout_period_end, amount_paid, and payment_date.' });
  }

  try {
    // Check if worker exists
    const workerCheck = await pool.query('SELECT id FROM workers WHERE id = $1', [worker_id]);
    if (workerCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Worker not found.' });
    }

    const insertQuery = `
      INSERT INTO payroll (
        worker_id, 
        payout_period_start, 
        payout_period_end, 
        amount_paid, 
        payment_date, 
        payment_status, 
        notes
      ) VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING *
    `;

    const result = await pool.query(insertQuery, [
      worker_id,
      payout_period_start,
      payout_period_end,
      amount_paid,
      payment_date,
      payment_status || 'paid',
      notes || null
    ]);
    const payout = result.rows[0];
    await logAction({
      userId: req.user.id,
      action: 'PAYROLL_PAYOUT',
      entity: 'payroll',
      entityId: payout.id,
      newData: payout,
      description: `Salary payout of ₹${payout.amount_paid} to worker ID ${payout.worker_id}`
    });
    res.status(201).json(payout);
  } catch (error) {
    console.error('Error logging payroll payment:', error.message);
    res.status(500).json({ error: 'Internal server error logging payroll payment.' });
  }
});

module.exports = router;
