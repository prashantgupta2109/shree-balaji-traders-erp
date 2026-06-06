-- Drop tables if they exist (for clean initialization)
DROP TABLE IF EXISTS audit_logs CASCADE;
DROP TABLE IF EXISTS progress_photos CASCADE;
DROP TABLE IF EXISTS todo_tasks CASCADE;
DROP TABLE IF EXISTS bills CASCADE;
DROP TABLE IF EXISTS expenses CASCADE;
DROP TABLE IF EXISTS material_logs CASCADE;
DROP TABLE IF EXISTS materials CASCADE;
DROP TABLE IF EXISTS payroll CASCADE;
DROP TABLE IF EXISTS attendance CASCADE;
DROP TABLE IF EXISTS workers CASCADE;
DROP TABLE IF EXISTS projects CASCADE;
DROP TABLE IF EXISTS users CASCADE;

-- 1. Users Table
CREATE TABLE users (
    id SERIAL PRIMARY KEY,
    username VARCHAR(50) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role VARCHAR(20) DEFAULT 'supervisor' CHECK (role IN ('admin', 'supervisor', 'worker')),
    full_name VARCHAR(100) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 2. Projects Table
CREATE TABLE projects (
    id SERIAL PRIMARY KEY,
    name VARCHAR(150) UNIQUE NOT NULL,
    description TEXT,
    contract_value NUMERIC(15, 2) DEFAULT 0.00,
    status VARCHAR(20) DEFAULT 'planning' CHECK (status IN ('planning', 'in_progress', 'completed', 'paused')),
    start_date DATE,
    end_date DATE,
    contract_url VARCHAR(255),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 3. Workers Table
CREATE TABLE workers (
    id SERIAL PRIMARY KEY,
    full_name VARCHAR(100) NOT NULL,
    phone VARCHAR(15),
    wage_type VARCHAR(20) NOT NULL CHECK (wage_type IN ('monthly_salaried', 'daily_wage')),
    wage_rate NUMERIC(10, 2) NOT NULL,
    qr_code_token VARCHAR(100) UNIQUE NOT NULL,
    status VARCHAR(20) DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
    supporting_docs JSONB,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 4. Attendance Table
CREATE TABLE attendance (
    id SERIAL PRIMARY KEY,
    worker_id INT REFERENCES workers(id) ON DELETE CASCADE,
    project_id INT REFERENCES projects(id) ON DELETE SET NULL,
    date DATE NOT NULL,
    status VARCHAR(15) NOT NULL CHECK (status IN ('present', 'absent', 'half_day')),
    marked_by INT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (worker_id, date)
);

-- 5. Payroll Table
CREATE TABLE payroll (
    id SERIAL PRIMARY KEY,
    worker_id INT REFERENCES workers(id) ON DELETE CASCADE,
    payout_period_start DATE NOT NULL,
    payout_period_end DATE NOT NULL,
    amount_paid NUMERIC(12, 2) NOT NULL,
    payment_date DATE NOT NULL,
    payment_status VARCHAR(15) DEFAULT 'paid' CHECK (payment_status IN ('paid', 'pending', 'cancelled')),
    notes TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 6. Materials Table
CREATE TABLE materials (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) UNIQUE NOT NULL,
    description TEXT,
    unit VARCHAR(20) NOT NULL, -- e.g. 'bags', 'kg', 'ton', 'brass'
    current_stock NUMERIC(12, 2) DEFAULT 0.00,
    alert_threshold NUMERIC(12, 2) DEFAULT 10.00,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 7. Material Logs Table
CREATE TABLE material_logs (
    id SERIAL PRIMARY KEY,
    material_id INT REFERENCES materials(id) ON DELETE CASCADE,
    project_id INT REFERENCES projects(id) ON DELETE SET NULL,
    log_type VARCHAR(15) NOT NULL CHECK (log_type IN ('procurement', 'consumption')),
    quantity NUMERIC(12, 2) NOT NULL,
    cost NUMERIC(12, 2) DEFAULT 0.00,
    supplier VARCHAR(150),
    logged_by INT REFERENCES users(id) ON DELETE SET NULL,
    logged_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 8. Expenses Table
CREATE TABLE expenses (
    id SERIAL PRIMARY KEY,
    project_id INT REFERENCES projects(id) ON DELETE CASCADE,
    category VARCHAR(50) NOT NULL, -- e.g. 'fuel', 'food', 'machinery', 'rent', 'misc'
    amount NUMERIC(12, 2) NOT NULL,
    description TEXT,
    receipt_url VARCHAR(255),
    expense_date DATE NOT NULL,
    logged_by INT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 9. Government Bills Table
CREATE TABLE bills (
    id SERIAL PRIMARY KEY,
    project_id INT REFERENCES projects(id) ON DELETE CASCADE,
    bill_number VARCHAR(50) NOT NULL,
    gross_amount NUMERIC(15, 2) NOT NULL,
    net_amount_received NUMERIC(15, 2) DEFAULT 0.00,
    status VARCHAR(20) DEFAULT 'submitted' CHECK (status IN ('submitted', 'approved', 'paid')),
    submitted_date DATE NOT NULL,
    payment_date DATE,
    transaction_ref VARCHAR(100),
    bill_url VARCHAR(255),
    logged_by INT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 9. ToDo Tasks Table
CREATE TABLE todo_tasks (
    id SERIAL PRIMARY KEY,
    title VARCHAR(150) NOT NULL,
    description TEXT,
    status VARCHAR(20) DEFAULT 'todo' CHECK (status IN ('todo', 'in_progress', 'completed')),
    priority VARCHAR(15) DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'critical')),
    project_id INT REFERENCES projects(id) ON DELETE CASCADE,
    deadline DATE,
    created_by INT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 10. Progress Photos Table
CREATE TABLE progress_photos (
    id SERIAL PRIMARY KEY,
    project_id INT REFERENCES projects(id) ON DELETE CASCADE,
    photo_url VARCHAR(255) NOT NULL,
    description TEXT,
    uploaded_by INT REFERENCES users(id) ON DELETE SET NULL,
    uploaded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 11. Audit Logs Table
CREATE TABLE audit_logs (
    id SERIAL PRIMARY KEY,
    user_id INT REFERENCES users(id) ON DELETE SET NULL,
    action VARCHAR(100) NOT NULL,
    table_name VARCHAR(50) NOT NULL,
    record_id INT,
    old_values JSONB,
    new_values JSONB,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Create indexes for performance on foreign keys
CREATE INDEX idx_attendance_worker ON attendance(worker_id);
CREATE INDEX idx_attendance_date ON attendance(date);
CREATE INDEX idx_payroll_worker ON payroll(worker_id);
CREATE INDEX idx_material_logs_project ON material_logs(project_id);
CREATE INDEX idx_expenses_project ON expenses(project_id);
CREATE INDEX idx_todo_project ON todo_tasks(project_id);
CREATE INDEX idx_photos_project ON progress_photos(project_id);
CREATE INDEX idx_audit_created ON audit_logs(created_at DESC);
