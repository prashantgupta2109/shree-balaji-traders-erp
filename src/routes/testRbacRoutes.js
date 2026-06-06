const express = require('express');
const { authenticateToken, authorizeRoles } = require('../middleware/auth');
const router = express.Router();

// Admin-only route
router.get('/admin-only', authenticateToken, authorizeRoles('admin'), (req, res) => {
  res.json({
    message: 'Access granted to Admin role.',
    user: req.user
  });
});

// Supervisor or Admin route
router.get('/supervisor-or-admin', authenticateToken, authorizeRoles('admin', 'supervisor'), (req, res) => {
  res.json({
    message: 'Access granted to Supervisor or Admin role.',
    user: req.user
  });
});

// Any role route (Admin, Supervisor, Worker)
router.get('/any-role', authenticateToken, authorizeRoles('admin', 'supervisor', 'worker'), (req, res) => {
  res.json({
    message: 'Access granted to any valid role.',
    user: req.user
  });
});

module.exports = router;
