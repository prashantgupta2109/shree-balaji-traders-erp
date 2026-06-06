const express = require('express');
const cors = require('cors');
const { pool } = require('./config/db');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 5000;

const authRoutes = require('./routes/authRoutes');
const testRbacRoutes = require('./routes/testRbacRoutes');
const dashboardRoutes = require('./routes/dashboardRoutes');
const projectRoutes = require('./routes/projectRoutes');
const workerRoutes = require('./routes/workerRoutes');
const attendanceRoutes = require('./routes/attendanceRoutes');
const payrollRoutes = require('./routes/payrollRoutes');
const materialRoutes = require('./routes/materialRoutes');
const expenseRoutes = require('./routes/expenseRoutes');
const billingRoutes = require('./routes/billingRoutes');
const todoRoutes = require('./routes/todoRoutes');
const reportRoutes = require('./routes/reportRoutes');
const uploadRoutes = require('./routes/uploadRoutes');
const backupRoutes = require('./routes/backupRoutes');
const path = require('path');
const fs = require('fs');
const { authenticateToken } = require('./middleware/auth');

// Ensure uploads directory exists on startup
const uploadDir = path.join(__dirname, '../uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

// Ensure backups directory exists on startup
const backupDir = path.join(__dirname, '../backups');
if (!fs.existsSync(backupDir)) {
  fs.mkdirSync(backupDir, { recursive: true });
}

// Middleware
app.use(cors());
app.use(express.json());
app.use('/uploads', authenticateToken, express.static(uploadDir));

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/test', testRbacRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/projects', projectRoutes);
app.use('/api/workers', workerRoutes);
app.use('/api/attendance', attendanceRoutes);
app.use('/api/payroll', payrollRoutes);
app.use('/api/materials', materialRoutes);
app.use('/api/expenses', expenseRoutes);
app.use('/api/billing', billingRoutes);
app.use('/api/todo', todoRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/upload', uploadRoutes);
app.use('/api/backup', backupRoutes);

// Basic health check route
app.get('/api/health', async (req, res) => {
  try {
    const dbCheck = await pool.query('SELECT NOW()');
    res.json({
      status: 'UP',
      message: 'SHREE BALAJI TRADERS ERP Backend is running.',
      database: 'Connected',
      timestamp: dbCheck.rows[0].now
    });
  } catch (error) {
    res.status(500).json({
      status: 'DOWN',
      message: 'ERP Backend is running, but database connection failed.',
      error: error.message
    });
  }
});

// Serve the frontend (index.html) for all non-API routes
const frontendPath = path.join(__dirname, '../index.html');
if (fs.existsSync(frontendPath)) {
  app.get('/', (req, res) => {
    res.sendFile(frontendPath);
  });
}

// Start server
app.listen(PORT, async () => {
  console.log(`===================================================`);
  console.log(`Server is running on http://localhost:${PORT}`);
  console.log(`===================================================`);
  
  // Test DB connection immediately on startup
  try {
    const client = await pool.connect();
    console.log('Successfully connected to database: balajis_erp');
    client.release();
  } catch (err) {
    console.error('Database connection test failed on startup:', err.message);
  }
});
