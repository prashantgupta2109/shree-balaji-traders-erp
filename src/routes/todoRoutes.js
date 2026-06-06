const express = require('express');
const { pool } = require('../config/db');
const { authenticateToken, authorizeRoles } = require('../middleware/auth');
const { logAction } = require('../utils/auditLogger');

const router = express.Router();

// GET /api/todo - Protected: Admin and Supervisor
router.get('/', authenticateToken, authorizeRoles('admin', 'supervisor'), async (req, res) => {
  const { project_id, status } = req.query;
  try {
    let query = `
      SELECT 
        t.id, 
        t.title, 
        t.description, 
        t.status, 
        t.priority, 
        t.project_id, 
        t.deadline,
        t.created_by,
        p.name as project_name,
        u.full_name as creator_name
      FROM todo_tasks t
      LEFT JOIN projects p ON t.project_id = p.id
      LEFT JOIN users u ON t.created_by = u.id
    `;
    const params = [];
    const whereClauses = [];
    
    if (project_id) {
      params.push(project_id);
      whereClauses.push(`t.project_id = $${params.length}`);
    }
    if (status) {
      params.push(status);
      whereClauses.push(`t.status = $${params.length}`);
    }
    
    if (whereClauses.length > 0) {
      query += ` WHERE ` + whereClauses.join(' AND ');
    }
    
    query += ` ORDER BY 
      CASE t.priority 
        WHEN 'critical' THEN 1 
        WHEN 'high' THEN 2 
        WHEN 'medium' THEN 3 
        WHEN 'low' THEN 4 
        ELSE 5 
      END ASC, 
      t.deadline ASC NULLS LAST, 
      t.id DESC`;
    
    const result = await pool.query(query, params);
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching tasks:', error.message);
    res.status(500).json({ error: 'Internal server error fetching tasks.' });
  }
});

// POST /api/todo - Protected: Admin and Supervisor
router.post('/', authenticateToken, authorizeRoles('admin', 'supervisor'), async (req, res) => {
  const { title, description, priority, project_id, deadline } = req.body;
  const userId = req.user.id;

  if (!title) {
    return res.status(400).json({ error: 'Missing required field: title.' });
  }

  const taskPriority = priority || 'medium';
  if (!['low', 'medium', 'high', 'critical'].includes(taskPriority)) {
    return res.status(400).json({ error: 'Invalid priority level.' });
  }

  try {
    if (project_id) {
      const projCheck = await pool.query('SELECT id FROM projects WHERE id = $1', [project_id]);
      if (projCheck.rows.length === 0) {
        return res.status(404).json({ error: 'Project not found.' });
      }
    }

    const insertQuery = `
      INSERT INTO todo_tasks (
        title, 
        description, 
        priority, 
        project_id, 
        deadline, 
        created_by
      ) VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING *
    `;

    const result = await pool.query(insertQuery, [
      title,
      description || null,
      taskPriority,
      project_id || null,
      deadline || null,
      userId
    ]);

    // Audit log
    await logAction({
      userId,
      action: 'TODO_CREATED',
      entity: 'todo_tasks',
      entityId: result.rows[0].id,
      newData: { title, priority: taskPriority, project_id, deadline },
      description: `Task created: "${title}" with priority ${taskPriority}`
    });

    res.status(201).json(result.rows[0]);
  } catch (error) {
    console.error('Error creating task:', error.message);
    res.status(500).json({ error: 'Internal server error creating task.' });
  }
});

// PUT /api/todo/:id - Protected: Admin and Supervisor
router.put('/:id', authenticateToken, authorizeRoles('admin', 'supervisor'), async (req, res) => {
  const { id } = req.params;
  const fields = req.body;

  try {
    const taskCheck = await pool.query('SELECT id FROM todo_tasks WHERE id = $1', [id]);
    if (taskCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Task not found.' });
    }

    if (fields.status && !['todo', 'in_progress', 'completed'].includes(fields.status)) {
      return res.status(400).json({ error: 'Invalid status value.' });
    }
    if (fields.priority && !['low', 'medium', 'high', 'critical'].includes(fields.priority)) {
      return res.status(400).json({ error: 'Invalid priority value.' });
    }

    if (fields.project_id) {
      const projCheck = await pool.query('SELECT id FROM projects WHERE id = $1', [fields.project_id]);
      if (projCheck.rows.length === 0) {
        return res.status(404).json({ error: 'Project not found.' });
      }
    }

    const setClauses = [];
    const params = [];
    let idx = 1;

    const allowedFields = ['title', 'description', 'status', 'priority', 'project_id', 'deadline'];
    for (const key of allowedFields) {
      if (fields[key] !== undefined) {
        setClauses.push(`${key} = $${idx}`);
        params.push(fields[key]);
        idx++;
      }
    }

    if (setClauses.length === 0) {
      return res.status(400).json({ error: 'No fields to update.' });
    }

    params.push(id);
    const updateQuery = `
      UPDATE todo_tasks 
      SET ${setClauses.join(', ')} 
      WHERE id = $${idx}
      RETURNING *
    `;

    const result = await pool.query(updateQuery, params);

    // Audit log
    await logAction({
      userId: req.user.id,
      action: 'TODO_UPDATED',
      entity: 'todo_tasks',
      entityId: parseInt(id),
      newData: fields,
      description: `Task ID ${id} updated: ${Object.keys(fields).join(', ')}`
    });

    res.json(result.rows[0]);
  } catch (error) {
    console.error('Error updating task:', error.message);
    res.status(500).json({ error: 'Internal server error updating task.' });
  }
});

// DELETE /api/todo/:id - Protected: Admin and Supervisor
router.delete('/:id', authenticateToken, authorizeRoles('admin', 'supervisor'), async (req, res) => {
  const { id } = req.params;

  try {
    const taskCheck = await pool.query('SELECT id, title FROM todo_tasks WHERE id = $1', [id]);
    if (taskCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Task not found.' });
    }
    const taskTitle = taskCheck.rows[0].title;

    await pool.query('DELETE FROM todo_tasks WHERE id = $1', [id]);

    // Audit log
    await logAction({
      userId: req.user.id,
      action: 'TODO_DELETED',
      entity: 'todo_tasks',
      entityId: parseInt(id),
      oldData: { title: taskTitle },
      description: `Task deleted: "${taskTitle}" (ID ${id})`
    });

    res.json({ message: 'Task deleted successfully.' });
  } catch (error) {
    console.error('Error deleting task:', error.message);
    res.status(500).json({ error: 'Internal server error deleting task.' });
  }
});

module.exports = router;
