const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pool } = require('./db');

// Securely hash default admin password using SHA-256
function hashPassword(password) {
  return crypto.createHash('sha256').update(password).digest('hex');
}

async function initializeDatabase() {
  console.log('Starting database initialization...');
  
  const schemaPath = path.join(__dirname, 'schema.sql');
  if (!fs.existsSync(schemaPath)) {
    console.error(`Error: schema.sql file not found at ${schemaPath}`);
    process.exit(1);
  }

  const sql = fs.readFileSync(schemaPath, 'utf8');

  try {
    console.log('Connecting to database...');
    // Run the schema query
    await pool.query(sql);
    console.log('Successfully created all 10 tables and indexes.');

    // Seed initial admin user: Mr. Vinod
    const username = 'admin';
    const rawPassword = 'password123';
    const passwordHash = hashPassword(rawPassword);
    const fullName = 'Mr. Vinod';
    const role = 'admin';

    console.log('Checking for existing admin account...');
    const checkUser = await pool.query('SELECT id FROM users WHERE username = $1', [username]);

    if (checkUser.rows.length === 0) {
      console.log('Seeding initial admin account...');
      await pool.query(
        'INSERT INTO users (username, password_hash, role, full_name) VALUES ($1, $2, $3, $4)',
        [username, passwordHash, role, fullName]
      );
      console.log('SUCCESS: Seeded Administrator Account.');
    } else {
      console.log('Admin account already exists.');
    }

    // Seed initial projects
    console.log('Seeding mock projects...');
    await pool.query(`
      INSERT INTO projects (name, description, contract_value, status, start_date, end_date) VALUES
      ('Govt. Highway Bypass - Phase 1', 'Construction of a 4-lane national highway bypass.', 4500000.00, 'in_progress', '2026-01-10', '2026-12-31'),
      ('Commercial Complex Sector 4', 'Building a multi-story commercial complex with parking.', 8250000.00, 'in_progress', '2026-03-01', '2027-06-30'),
      ('Residential Block P-9', 'Residential apartment construction.', 2800000.00, 'completed', '2025-09-15', '2026-05-15'),
      ('Mahanadi Bridge Restoration', 'Repairing the structural pillars and expanding lanes of Mahanadi bridge.', 12000000.00, 'planning', '2026-07-01', '2028-03-01')
      ON CONFLICT (name) DO NOTHING;
    `);

    // Seed initial workers
    console.log('Seeding mock workers...');
    await pool.query(`
      INSERT INTO workers (full_name, phone, wage_type, wage_rate, qr_code_token, status) VALUES
      ('Ramesh Kumar', '9876543210', 'daily_wage', 600.00, 'QR-W-001', 'active'),
      ('Sohan Singh', '8765432109', 'monthly_salaried', 18000.00, 'QR-W-002', 'active'),
      ('Vijay Yadav', '7654321098', 'daily_wage', 550.00, 'QR-W-003', 'active'),
      ('Sunil Sharma', '6543210987', 'daily_wage', 500.00, 'QR-W-004', 'inactive')
      ON CONFLICT (qr_code_token) DO NOTHING;
    `);

    // Seed initial materials
    console.log('Seeding mock materials...');
    await pool.query(`
      INSERT INTO materials (name, description, unit, current_stock, alert_threshold) VALUES
      ('Ultratech Cement', 'High strength portland pozzolana cement.', 'bags', 450.00, 100.00),
      ('TMT Steel Rods (12mm)', 'Thermo-Mechanically Treated reinforcement steel.', 'ton', 8.50, 10.00),
      ('River Sand', 'Fine aggregate sand from Mahanadi riverbed.', 'brass', 12.00, 5.00),
      ('Red Bricks', 'Clay fired bricks.', 'pieces', 1200.00, 5000.00)
      ON CONFLICT (name) DO NOTHING;
    `);

    // Seed initial expenses
    console.log('Seeding mock expenses...');
    await pool.query(`DELETE FROM expenses`);
    await pool.query(`
      INSERT INTO expenses (project_id, category, amount, description, expense_date) VALUES
      ((SELECT id FROM projects LIMIT 1), 'fuel', 15000.00, 'Diesel for JCB excavator at Highway Bypass site', CURRENT_DATE - INTERVAL '5 days'),
      ((SELECT id FROM projects LIMIT 1), 'food', 8000.00, 'Weekly meals for site workers', CURRENT_DATE - INTERVAL '3 days'),
      ((SELECT id FROM projects OFFSET 1 LIMIT 1), 'machinery', 120000.00, 'Monthly lease for concrete mixer machine', CURRENT_DATE - INTERVAL '10 days'),
      ((SELECT id FROM projects OFFSET 1 LIMIT 1), 'misc', 102000.00, 'Purchase of tools, gloves, safety boots', CURRENT_DATE - INTERVAL '1 day')
    `);

    console.log('Seeded all mock data successfully.');
    console.log('Database initialization completed successfully.');
    process.exit(0);
  } catch (error) {
    console.error('Database initialization failed:', error.message);
    process.exit(1);
  }
}

initializeDatabase();
