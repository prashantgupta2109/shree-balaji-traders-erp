const express = require('express');
const { pool } = require('../config/db');
const { authenticateToken, authorizeRoles } = require('../middleware/auth');
const { logAction } = require('../utils/auditLogger');

const router = express.Router();

// GET /api/materials - Protected: Admin and Supervisor
router.get('/', authenticateToken, authorizeRoles('admin', 'supervisor'), async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM materials ORDER BY id ASC');
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching materials:', error.message);
    res.status(500).json({ error: 'Internal server error fetching materials.' });
  }
});

// GET /api/materials/logs - Protected: Admin and Supervisor
router.get('/logs', authenticateToken, authorizeRoles('admin', 'supervisor'), async (req, res) => {
  try {
    const query = `
      SELECT 
        ml.id, 
        ml.log_type, 
        ml.quantity, 
        ml.cost, 
        ml.supplier, 
        ml.logged_at,
        m.name as material_name, 
        m.unit as material_unit,
        p.name as project_name,
        u.full_name as logged_by_name
      FROM material_logs ml
      JOIN materials m ON ml.material_id = m.id
      LEFT JOIN projects p ON ml.project_id = p.id
      LEFT JOIN users u ON ml.logged_by = u.id
      ORDER BY ml.logged_at DESC, ml.id DESC
      LIMIT 50
    `;
    const result = await pool.query(query);
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching material logs:', error.message);
    res.status(500).json({ error: 'Internal server error fetching material logs.' });
  }
});

// POST /api/materials/logs - Protected: Admin only
router.post('/logs', authenticateToken, authorizeRoles('admin'), async (req, res) => {
  const { material_id, project_id, log_type, quantity, cost, supplier } = req.body;
  const userId = req.user.id;

  if (!material_id || !log_type || quantity === undefined) {
    return res.status(400).json({ error: 'Missing required payload fields: material_id, log_type, and quantity.' });
  }

  const parsedQty = parseFloat(quantity);
  if (isNaN(parsedQty) || parsedQty <= 0) {
    return res.status(400).json({ error: 'Quantity must be a positive number.' });
  }

  if (log_type !== 'procurement' && log_type !== 'consumption') {
    return res.status(400).json({ error: 'Invalid log_type. Valid types are: procurement, consumption.' });
  }

  try {
    // 1. Fetch material details
    const materialRes = await pool.query('SELECT current_stock, name FROM materials WHERE id = $1', [material_id]);
    if (materialRes.rows.length === 0) {
      return res.status(404).json({ error: 'Material not found.' });
    }

    const currentStock = parseFloat(materialRes.rows[0].current_stock);

    // 2. Validate stock for consumption
    if (log_type === 'consumption' && currentStock < parsedQty) {
      return res.status(400).json({ 
        error: `Insufficient stock for ${materialRes.rows[0].name}. Current stock: ${currentStock}, requested: ${parsedQty}` 
      });
    }

    // 3. Run stock update and ledger insertion in transaction
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // Update materials current_stock
      const stockChange = log_type === 'procurement' ? parsedQty : -parsedQty;
      await client.query(
        'UPDATE materials SET current_stock = current_stock + $1 WHERE id = $2',
        [stockChange, material_id]
      );

      // Insert material log
      const insertQuery = `
        INSERT INTO material_logs (
          material_id, 
          project_id, 
          log_type, 
          quantity, 
          cost, 
          supplier, 
          logged_by
        ) VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING *
      `;
      const result = await client.query(insertQuery, [
        material_id,
        project_id || null,
        log_type,
        parsedQty,
        cost || 0.00,
        supplier || null,
        userId
      ]);

      await client.query('COMMIT');

      // Audit log
      await logAction({
        userId,
        action: 'MATERIAL_LOG',
        entity: 'material_logs',
        entityId: result.rows[0].id,
        newData: { material_id, log_type, quantity: parsedQty, cost, supplier, project_id },
        description: `Material ${log_type}: ${parsedQty} units of material ID ${material_id}`
      });

      res.status(201).json(result.rows[0]);
    } catch (transactionErr) {
      await client.query('ROLLBACK');
      throw transactionErr;
    } finally {
      client.release();
    }

  } catch (error) {
    console.error('Error logging material transaction:', error.message);
    res.status(500).json({ error: 'Internal server error logging material transaction.' });
  }
});

// POST /api/materials - Protected: Admin only
// Creates a new material inventory item
router.post('/', authenticateToken, authorizeRoles('admin'), async (req, res) => {
  const { name, description, unit, alert_threshold, current_stock } = req.body;
  const userId = req.user.id;

  if (!name || !unit) {
    return res.status(400).json({ error: 'Missing required fields: name and unit.' });
  }

  try {
    // Check if material name already exists
    const dupCheck = await pool.query('SELECT id FROM materials WHERE LOWER(name) = LOWER($1)', [name]);
    if (dupCheck.rows.length > 0) {
      return res.status(400).json({ error: `Material with name "${name}" already exists.` });
    }

    const alertVal = alert_threshold !== undefined ? parseFloat(alert_threshold) : 10.00;
    const stockVal = current_stock !== undefined ? parseFloat(current_stock) : 0.00;

    const insertQuery = `
      INSERT INTO materials (name, description, unit, alert_threshold, current_stock)
      VALUES ($1, $2, $3, $4, $5)
      RETURNING *
    `;
    const result = await pool.query(insertQuery, [
      name.trim(),
      description || null,
      unit.trim(),
      alertVal,
      stockVal
    ]);

    // Audit Log
    await logAction({
      userId,
      action: 'MATERIAL_CREATE',
      entity: 'materials',
      entityId: result.rows[0].id,
      newData: result.rows[0],
      description: `Created new material item: ${name}`
    });

    res.status(201).json(result.rows[0]);
  } catch (error) {
    console.error('Error creating material:', error.message);
    res.status(500).json({ error: 'Internal server error creating material.' });
  }
});

module.exports = router;
