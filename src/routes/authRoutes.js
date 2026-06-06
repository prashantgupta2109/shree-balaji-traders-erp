const express = require('express');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { pool } = require('../config/db');
const { authenticateToken } = require('../middleware/auth');
require('dotenv').config();

const router = express.Router();

// Helper to hash password matching the DB initialization
function hashPassword(password) {
  return crypto.createHash('sha256').update(password).digest('hex');
}

// POST /api/auth/login
router.post('/login', async (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required.' });
  }

  try {
    const userResult = await pool.query('SELECT * FROM users WHERE username = $1', [username.toLowerCase()]);
    if (userResult.rows.length === 0) {
      return res.status(401).json({ error: 'Invalid username or password.' });
    }

    const user = userResult.rows[0];
    const passwordHash = hashPassword(password);

    if (user.password_hash !== passwordHash) {
      return res.status(401).json({ error: 'Invalid username or password.' });
    }

    // Sign JWT Token
    const tokenPayload = {
      id: user.id,
      username: user.username,
      role: user.role,
      fullName: user.full_name
    };

    const token = jwt.sign(tokenPayload, process.env.JWT_SECRET, {
      expiresIn: process.env.JWT_EXPIRY || '8h'
    });

    res.json({
      message: 'Login successful.',
      token,
      user: {
        id: user.id,
        username: user.username,
        role: user.role,
        fullName: user.full_name
      }
    });

  } catch (error) {
    console.error('Login error:', error.message);
    res.status(500).json({ error: 'Internal server error during login.' });
  }
});

// GET /api/auth/me - Protected
router.get('/me', authenticateToken, async (req, res) => {
  res.json({
    user: req.user
  });
});

// PUT /api/auth/me - Protected: Update username/password for current user
router.put('/me', authenticateToken, async (req, res) => {
  const { username, password } = req.body;
  const userId = req.user.id;

  if (!username && !password) {
    return res.status(400).json({ error: 'Provide a new username or password to update.' });
  }

  try {
    const currentUser = await pool.query('SELECT * FROM users WHERE id = $1', [userId]);
    if (currentUser.rows.length === 0) {
      return res.status(404).json({ error: 'User not found.' });
    }

    const updates = [];
    const params = [];
    let idx = 1;

    if (username) {
      const lowerUsername = username.toLowerCase();
      const existingUser = await pool.query('SELECT id FROM users WHERE username = $1 AND id <> $2', [lowerUsername, userId]);
      if (existingUser.rows.length > 0) {
        return res.status(409).json({ error: 'Username is already taken.' });
      }
      updates.push(`username = $${idx}`);
      params.push(lowerUsername);
      idx++;
    }

    if (password) {
      const crypto = require('crypto');
      const passwordHash = crypto.createHash('sha256').update(password).digest('hex');
      updates.push(`password_hash = $${idx}`);
      params.push(passwordHash);
      idx++;
    }

    params.push(userId);
    const updateSql = `UPDATE users SET ${updates.join(', ')} WHERE id = $${idx} RETURNING id, username, full_name, role`;
    const result = await pool.query(updateSql, params);
    const updatedUser = result.rows[0];

    const tokenPayload = {
      id: updatedUser.id,
      username: updatedUser.username,
      role: updatedUser.role,
      fullName: updatedUser.full_name
    };

    const token = jwt.sign(tokenPayload, process.env.JWT_SECRET, {
      expiresIn: process.env.JWT_EXPIRY || '8h'
    });

    res.json({
      message: 'Account credentials updated successfully.',
      token,
      user: {
        id: updatedUser.id,
        username: updatedUser.username,
        role: updatedUser.role,
        fullName: updatedUser.full_name
      }
    });
  } catch (error) {
    console.error('Error updating user credentials:', error.message);
    res.status(500).json({ error: 'Internal server error while updating credentials.' });
  }
});

module.exports = router;
