const express = require('express');
const { pool } = require('../config/db');
const { authenticateToken, authorizeRoles } = require('../middleware/auth');

const router = express.Router();

// 1. GET /api/reports/financial/excel - Admin only
router.get('/financial/excel', authenticateToken, authorizeRoles('admin'), async (req, res) => {
  try {
    const query = `
      SELECT 
        p.name,
        p.status,
        p.start_date,
        p.end_date,
        p.contract_value,
        COALESCE(expenses_sum.total, 0) as direct_expenses,
        COALESCE(materials_sum.total, 0) as material_costs,
        COALESCE(labor_sum.total, 0) as labor_costs,
        COALESCE(billed_sum.total, 0) as total_billed,
        COALESCE(received_sum.total, 0) as total_received
      FROM projects p
      LEFT JOIN (
        SELECT project_id, SUM(amount) as total FROM expenses GROUP BY project_id
      ) expenses_sum ON p.id = expenses_sum.project_id
      LEFT JOIN (
        SELECT project_id, SUM(cost) as total FROM material_logs WHERE log_type = 'consumption' GROUP BY project_id
      ) materials_sum ON p.id = materials_sum.project_id
      LEFT JOIN (
        SELECT 
          a.project_id,
          SUM(
            CASE 
              WHEN a.status = 'present' AND w.wage_type = 'daily_wage' THEN w.wage_rate
              WHEN a.status = 'half_day' AND w.wage_type = 'daily_wage' THEN w.wage_rate * 0.5
              WHEN a.status = 'present' AND w.wage_type = 'monthly_salaried' THEN w.wage_rate / 30.0
              WHEN a.status = 'half_day' AND w.wage_type = 'monthly_salaried' THEN (w.wage_rate / 30.0) * 0.5
              ELSE 0 
            END
          ) as total
        FROM attendance a
        JOIN workers w ON a.worker_id = w.id
        GROUP BY a.project_id
      ) labor_sum ON p.id = labor_sum.project_id
      LEFT JOIN (
        SELECT project_id, SUM(gross_amount) as total FROM bills GROUP BY project_id
      ) billed_sum ON p.id = billed_sum.project_id
      LEFT JOIN (
        SELECT project_id, SUM(net_amount_received) as total FROM bills WHERE status = 'paid' GROUP BY project_id
      ) received_sum ON p.id = received_sum.project_id
      ORDER BY p.id DESC
    `;

    const result = await pool.query(query);
    
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename=financial-ledger-${new Date().toISOString().split('T')[0]}.csv`);
    
    let csv = 'Project Name,Status,Start Date,End Date,Contract Value (INR),Labor Costs (INR),Material Costs (INR),Direct Expenses (INR),Total Project Cost (INR),Total Billed (INR),Total Received (INR),Net Balance (INR)\n';
    
    result.rows.forEach(r => {
      const startStr = r.start_date ? new Date(r.start_date).toLocaleDateString('en-IN') : '--';
      const endStr = r.end_date ? new Date(r.end_date).toLocaleDateString('en-IN') : '--';
      const totalCost = parseFloat(r.labor_costs) + parseFloat(r.material_costs) + parseFloat(r.direct_expenses);
      const balance = parseFloat(r.total_received) - totalCost;
      
      csv += `"${r.name.replace(/"/g, '""')}","${r.status}","${startStr}","${endStr}",${r.contract_value},${r.labor_costs},${r.material_costs},${r.direct_expenses},${totalCost},${r.total_billed},${r.total_received},${balance}\n`;
    });
    
    res.send(csv);
  } catch (error) {
    console.error('Error exporting financial excel:', error.message);
    res.status(500).send('Internal server error exporting excel.');
  }
});

// 2. GET /api/reports/financial/pdf - Admin only
router.get('/financial/pdf', authenticateToken, authorizeRoles('admin'), async (req, res) => {
  try {
    const query = `
      SELECT 
        p.name,
        p.status,
        p.start_date,
        p.end_date,
        p.contract_value,
        COALESCE(expenses_sum.total, 0) as direct_expenses,
        COALESCE(materials_sum.total, 0) as material_costs,
        COALESCE(labor_sum.total, 0) as labor_costs,
        COALESCE(billed_sum.total, 0) as total_billed,
        COALESCE(received_sum.total, 0) as total_received
      FROM projects p
      LEFT JOIN (
        SELECT project_id, SUM(amount) as total FROM expenses GROUP BY project_id
      ) expenses_sum ON p.id = expenses_sum.project_id
      LEFT JOIN (
        SELECT project_id, SUM(cost) as total FROM material_logs WHERE log_type = 'consumption' GROUP BY project_id
      ) materials_sum ON p.id = materials_sum.project_id
      LEFT JOIN (
        SELECT 
          a.project_id,
          SUM(
            CASE 
              WHEN a.status = 'present' AND w.wage_type = 'daily_wage' THEN w.wage_rate
              WHEN a.status = 'half_day' AND w.wage_type = 'daily_wage' THEN w.wage_rate * 0.5
              WHEN a.status = 'present' AND w.wage_type = 'monthly_salaried' THEN w.wage_rate / 30.0
              WHEN a.status = 'half_day' AND w.wage_type = 'monthly_salaried' THEN (w.wage_rate / 30.0) * 0.5
              ELSE 0 
            END
          ) as total
        FROM attendance a
        JOIN workers w ON a.worker_id = w.id
        GROUP BY a.project_id
      ) labor_sum ON p.id = labor_sum.project_id
      LEFT JOIN (
        SELECT project_id, SUM(gross_amount) as total FROM bills GROUP BY project_id
      ) billed_sum ON p.id = billed_sum.project_id
      LEFT JOIN (
        SELECT project_id, SUM(net_amount_received) as total FROM bills WHERE status = 'paid' GROUP BY project_id
      ) received_sum ON p.id = received_sum.project_id
      ORDER BY p.id DESC
    `;

    const result = await pool.query(query);

    let rowsHTML = '';
    let totalContractVal = 0;
    let totalLabor = 0;
    let totalMaterials = 0;
    let totalDirect = 0;
    let totalCosts = 0;
    let totalBilledVal = 0;
    let totalReceivedVal = 0;
    let totalBalanceVal = 0;

    result.rows.forEach(r => {
      const startStr = r.start_date ? new Date(r.start_date).toLocaleDateString('en-IN') : '--';
      const endStr = r.end_date ? new Date(r.end_date).toLocaleDateString('en-IN') : '--';
      const cost = parseFloat(r.labor_costs) + parseFloat(r.material_costs) + parseFloat(r.direct_expenses);
      const balance = parseFloat(r.total_received) - cost;

      totalContractVal += parseFloat(r.contract_value);
      totalLabor += parseFloat(r.labor_costs);
      totalMaterials += parseFloat(r.material_costs);
      totalDirect += parseFloat(r.direct_expenses);
      totalCosts += cost;
      totalBilledVal += parseFloat(r.total_billed);
      totalReceivedVal += parseFloat(r.total_received);
      totalBalanceVal += balance;

      rowsHTML += `
        <tr>
          <td><strong>${r.name}</strong><br><small style="color:#64748b;">${startStr} to ${endStr}</small></td>
          <td><span class="badge ${r.status}">${r.status.replace('_', ' ')}</span></td>
          <td class="text-right">₹${parseFloat(r.contract_value).toLocaleString('en-IN')}</td>
          <td class="text-right">₹${parseFloat(r.labor_costs).toLocaleString('en-IN')}</td>
          <td class="text-right">₹${parseFloat(r.material_costs).toLocaleString('en-IN')}</td>
          <td class="text-right">₹${parseFloat(r.direct_expenses).toLocaleString('en-IN')}</td>
          <td class="text-right" style="font-weight:600;">₹${cost.toLocaleString('en-IN')}</td>
          <td class="text-right">₹${parseFloat(r.total_billed).toLocaleString('en-IN')}</td>
          <td class="text-right">₹${parseFloat(r.total_received).toLocaleString('en-IN')}</td>
          <td class="text-right ${balance >= 0 ? 'text-success' : 'text-danger'}">₹${balance.toLocaleString('en-IN')}</td>
        </tr>
      `;
    });

    const html = `
      <!DOCTYPE html>
      <html>
      <head>
        <title>Financial Audit Ledger - Shree Balaji Traders</title>
        <style>
          body {
            font-family: 'Inter', sans-serif;
            margin: 40px;
            color: #0f172a;
            background: #fff;
          }
          .header {
            border-bottom: 2px solid #3b82f6;
            padding-bottom: 20px;
            margin-bottom: 20px;
            display: flex;
            justify-content: space-between;
            align-items: center;
          }
          .logo {
            font-size: 24px;
            font-weight: 700;
            color: #3b82f6;
          }
          .title {
            text-align: right;
          }
          .title h1 {
            margin: 0;
            font-size: 22px;
            color: #0f172a;
          }
          .title p {
            margin: 5px 0 0;
            font-size: 13px;
            color: #64748b;
          }
          table {
            width: 100%;
            border-collapse: collapse;
            margin-top: 20px;
          }
          th {
            background-color: #f8fafc;
            color: #475569;
            font-weight: 600;
            text-align: right;
            padding: 12px 10px;
            border-bottom: 2px solid #e2e8f0;
            font-size: 11px;
            text-transform: uppercase;
          }
          th:first-child, th:nth-child(2) {
            text-align: left;
          }
          td {
            padding: 12px 10px;
            border-bottom: 1px solid #e2e8f0;
            font-size: 13px;
            text-align: right;
          }
          td:first-child {
            text-align: left;
          }
          td:nth-child(2) {
            text-align: left;
          }
          .total-row {
            font-weight: 700;
            background-color: #f1f5f9 !important;
            border-top: 2px solid #cbd5e1;
            border-bottom: 2px solid #cbd5e1;
          }
          .badge {
            display: inline-block;
            padding: 3px 8px;
            font-size: 11px;
            font-weight: 500;
            border-radius: 4px;
            text-transform: capitalize;
          }
          .badge.planning { background-color: #f1f5f9; color: #475569; }
          .badge.in_progress { background-color: #e0f2fe; color: #0369a1; }
          .badge.completed { background-color: #dcfce7; color: #15803d; }
          .badge.paused { background-color: #fef3c7; color: #b45309; }
          .text-right { text-align: right; }
          .text-success { color: #16a34a; }
          .text-danger { color: #dc2626; }
          @media print {
            body { margin: 10px; }
            .no-print { display: none; }
            tr { page-break-inside: avoid; }
          }
        </style>
      </head>
      <body>
        <div class="header">
          <div class="logo">SHREE BALAJI TRADERS</div>
          <div class="title">
            <h1>Financial Audit Ledger</h1>
            <p>Generated on ${new Date().toLocaleDateString('en-IN')} | Authorized Admin Access Only</p>
          </div>
        </div>
        
        <table>
          <thead>
            <tr>
              <th style="width:20%;">Project Name</th>
              <th style="width:10%;">Status</th>
              <th>Contract Value</th>
              <th>Labor Costs</th>
              <th>Material Costs</th>
              <th>Operational Costs</th>
              <th>Total Site Cost</th>
              <th>Total Billed</th>
              <th>Payments Recd</th>
              <th>Net Balance</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHTML}
            <tr class="total-row">
              <td colspan="2">TOTAL</td>
              <td class="text-right">₹${totalContractVal.toLocaleString('en-IN')}</td>
              <td class="text-right">₹${totalLabor.toLocaleString('en-IN')}</td>
              <td class="text-right">₹${totalMaterials.toLocaleString('en-IN')}</td>
              <td class="text-right">₹${totalDirect.toLocaleString('en-IN')}</td>
              <td class="text-right">₹${totalCosts.toLocaleString('en-IN')}</td>
              <td class="text-right">₹${totalBilledVal.toLocaleString('en-IN')}</td>
              <td class="text-right">₹${totalReceivedVal.toLocaleString('en-IN')}</td>
              <td class="text-right ${totalBalanceVal >= 0 ? 'text-success' : 'text-danger'}">₹${totalBalanceVal.toLocaleString('en-IN')}</td>
            </tr>
          </tbody>
        </table>

        <div style="margin-top:40px; display:flex; justify-content:space-between; font-size:12px; color:#64748b;">
          <div>Certified true and correct by Vinod.</div>
          <div>Shree Balaji Traders ERP Systems</div>
        </div>

        <script>
          window.onload = function() {
            window.print();
          }
        </script>
      </body>
      </html>
    `;
    
    res.send(html);
  } catch (error) {
    console.error('Error generating financial PDF page:', error.message);
    res.status(500).send('Internal server error generating PDF.');
  }
});

// 3. GET /api/reports/attendance/excel - Admin only
router.get('/attendance/excel', authenticateToken, authorizeRoles('admin'), async (req, res) => {
  const now = new Date();
  const start_date = req.query.start_date || new Date(now.getFullYear(), now.getMonth(), 1).toISOString().split('T')[0];
  const end_date = req.query.end_date || new Date(now.getFullYear(), now.getMonth() + 1, 0).toISOString().split('T')[0];

  try {
    const query = `
      SELECT 
        w.full_name,
        w.phone,
        w.wage_type,
        w.wage_rate,
        COALESCE(att_counts.present_count, 0) as present_days,
        COALESCE(att_counts.half_day_count, 0) as half_days,
        COALESCE(att_counts.absent_count, 0) as absent_days,
        COALESCE(att_counts.calculated_earnings, 0) as calculated_earnings,
        COALESCE(pay_sum.total_paid, 0) as total_paid
      FROM workers w
      LEFT JOIN (
        SELECT 
          a.worker_id,
          COUNT(CASE WHEN a.status = 'present' THEN 1 END) as present_count,
          COUNT(CASE WHEN a.status = 'half_day' THEN 1 END) as half_day_count,
          COUNT(CASE WHEN a.status = 'absent' THEN 1 END) as absent_count,
          SUM(
            CASE 
              WHEN a.status = 'present' AND wrk.wage_type = 'daily_wage' THEN wrk.wage_rate
              WHEN a.status = 'half_day' AND wrk.wage_type = 'daily_wage' THEN wrk.wage_rate * 0.5
              WHEN a.status = 'present' AND wrk.wage_type = 'monthly_salaried' THEN wrk.wage_rate / 30.0
              WHEN a.status = 'half_day' AND wrk.wage_type = 'monthly_salaried' THEN (wrk.wage_rate / 30.0) * 0.5
              ELSE 0 
            END
          ) as calculated_earnings
        FROM attendance a
        JOIN workers wrk ON a.worker_id = wrk.id
        WHERE a.date >= $1 AND a.date <= $2
        GROUP BY a.worker_id
      ) att_counts ON w.id = att_counts.worker_id
      LEFT JOIN (
        SELECT 
          worker_id, 
          SUM(amount_paid) as total_paid 
        FROM payroll 
        WHERE payment_date >= $1 AND payment_date <= $2 AND payment_status = 'paid'
        GROUP BY worker_id
      ) pay_sum ON w.id = pay_sum.worker_id
      WHERE w.status = 'active'
      ORDER BY w.full_name ASC
    `;

    const result = await pool.query(query, [start_date, end_date]);

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename=attendance-wages-${start_date}-to-${end_date}.csv`);

    let csv = `Worker Wages Sheet (${start_date} to ${end_date})\n\n`;
    csv += 'Worker Name,Phone,Wage Type,Wage Rate,Present Days,Half Days,Absent Days,Calculated Earnings (INR),Amount Paid (INR),Outstanding (INR)\n';

    result.rows.forEach(r => {
      const rate = parseFloat(r.wage_rate);
      const earnings = parseFloat(r.calculated_earnings);
      const paid = parseFloat(r.total_paid);
      const outstanding = earnings - paid;
      
      csv += `"${r.full_name.replace(/"/g, '""')}","${r.phone || 'N/A'}","${r.wage_type}",${rate},${r.present_days},${r.half_days},${r.absent_days},${earnings},${paid},${outstanding}\n`;
    });

    res.send(csv);
  } catch (error) {
    console.error('Error exporting attendance excel:', error.message);
    res.status(500).send('Internal server error exporting attendance excel.');
  }
});

// 4. GET /api/reports/attendance/pdf - Admin only
router.get('/attendance/pdf', authenticateToken, authorizeRoles('admin'), async (req, res) => {
  const now = new Date();
  const start_date = req.query.start_date || new Date(now.getFullYear(), now.getMonth(), 1).toISOString().split('T')[0];
  const end_date = req.query.end_date || new Date(now.getFullYear(), now.getMonth() + 1, 0).toISOString().split('T')[0];

  try {
    const query = `
      SELECT 
        w.full_name,
        w.phone,
        w.wage_type,
        w.wage_rate,
        COALESCE(att_counts.present_count, 0) as present_days,
        COALESCE(att_counts.half_day_count, 0) as half_days,
        COALESCE(att_counts.absent_count, 0) as absent_days,
        COALESCE(att_counts.calculated_earnings, 0) as calculated_earnings,
        COALESCE(pay_sum.total_paid, 0) as total_paid
      FROM workers w
      LEFT JOIN (
        SELECT 
          a.worker_id,
          COUNT(CASE WHEN a.status = 'present' THEN 1 END) as present_count,
          COUNT(CASE WHEN a.status = 'half_day' THEN 1 END) as half_day_count,
          COUNT(CASE WHEN a.status = 'absent' THEN 1 END) as absent_count,
          SUM(
            CASE 
              WHEN a.status = 'present' AND wrk.wage_type = 'daily_wage' THEN wrk.wage_rate
              WHEN a.status = 'half_day' AND wrk.wage_type = 'daily_wage' THEN wrk.wage_rate * 0.5
              WHEN a.status = 'present' AND wrk.wage_type = 'monthly_salaried' THEN wrk.wage_rate / 30.0
              WHEN a.status = 'half_day' AND wrk.wage_type = 'monthly_salaried' THEN (wrk.wage_rate / 30.0) * 0.5
              ELSE 0 
            END
          ) as calculated_earnings
        FROM attendance a
        JOIN workers wrk ON a.worker_id = wrk.id
        WHERE a.date >= $1 AND a.date <= $2
        GROUP BY a.worker_id
      ) att_counts ON w.id = att_counts.worker_id
      LEFT JOIN (
        SELECT 
          worker_id, 
          SUM(amount_paid) as total_paid 
        FROM payroll 
        WHERE payment_date >= $1 AND payment_date <= $2 AND payment_status = 'paid'
        GROUP BY worker_id
      ) pay_sum ON w.id = pay_sum.worker_id
      WHERE w.status = 'active'
      ORDER BY w.full_name ASC
    `;

    const result = await pool.query(query, [start_date, end_date]);

    let rowsHTML = '';
    let grandEarnings = 0;
    let grandPaid = 0;
    let grandOutstanding = 0;

    result.rows.forEach(r => {
      const earnings = parseFloat(r.calculated_earnings);
      const paid = parseFloat(r.total_paid);
      const outstanding = earnings - paid;

      grandEarnings += earnings;
      grandPaid += paid;
      grandOutstanding += outstanding;

      const rateLabel = r.wage_type === 'monthly_salaried' ? `₹${parseFloat(r.wage_rate).toLocaleString('en-IN')}/mo` : `₹${parseFloat(r.wage_rate).toLocaleString('en-IN')}/day`;

      rowsHTML += `
        <tr>
          <td><strong>${r.full_name}</strong><br><small style="color:#64748b;">${r.phone || 'N/A'}</small></td>
          <td><span style="font-size:12px; font-weight:500;">${r.wage_type.replace('_', ' ')}</span><br><small style="color:#64748b;">${rateLabel}</small></td>
          <td class="text-center" style="font-weight:600; color:#16a34a;">${r.present_days}</td>
          <td class="text-center" style="font-weight:600; color:#b45309;">${r.half_days}</td>
          <td class="text-center" style="font-weight:600; color:#dc2626;">${r.absent_days}</td>
          <td class="text-right">₹${earnings.toLocaleString('en-IN')}</td>
          <td class="text-right" style="color:#16a34a;">₹${paid.toLocaleString('en-IN')}</td>
          <td class="text-right ${outstanding > 0 ? 'text-danger' : ''}" style="font-weight:600;">₹${outstanding.toLocaleString('en-IN')}</td>
        </tr>
      `;
    });

    const html = `
      <!DOCTYPE html>
      <html>
      <head>
        <title>Worker Timesheet & Wages - Shree Balaji Traders</title>
        <style>
          body {
            font-family: 'Inter', sans-serif;
            margin: 40px;
            color: #0f172a;
            background: #fff;
          }
          .header {
            border-bottom: 2px solid #3b82f6;
            padding-bottom: 20px;
            margin-bottom: 20px;
            display: flex;
            justify-content: space-between;
            align-items: center;
          }
          .logo {
            font-size: 24px;
            font-weight: 700;
            color: #3b82f6;
          }
          .title {
            text-align: right;
          }
          .title h1 {
            margin: 0;
            font-size: 22px;
            color: #0f172a;
          }
          .title p {
            margin: 5px 0 0;
            font-size: 13px;
            color: #64748b;
          }
          table {
            width: 100%;
            border-collapse: collapse;
            margin-top: 20px;
          }
          th {
            background-color: #f8fafc;
            color: #475569;
            font-weight: 600;
            text-align: right;
            padding: 12px 10px;
            border-bottom: 2px solid #e2e8f0;
            font-size: 11px;
            text-transform: uppercase;
          }
          th:first-child, th:nth-child(2) {
            text-align: left;
          }
          th.text-center {
            text-align: center;
          }
          td {
            padding: 12px 10px;
            border-bottom: 1px solid #e2e8f0;
            font-size: 13px;
            text-align: right;
          }
          td:first-child {
            text-align: left;
          }
          td:nth-child(2) {
            text-align: left;
          }
          td.text-center {
            text-align: center;
          }
          .total-row {
            font-weight: 700;
            background-color: #f1f5f9 !important;
            border-top: 2px solid #cbd5e1;
            border-bottom: 2px solid #cbd5e1;
          }
          .text-success { color: #16a34a; }
          .text-danger { color: #dc2626; }
          @media print {
            body { margin: 10px; }
            .no-print { display: none; }
            tr { page-break-inside: avoid; }
          }
        </style>
      </head>
      <body>
        <div class="header">
          <div class="logo">SHREE BALAJI TRADERS</div>
          <div class="title">
            <h1>Worker Attendance & Wages Sheet</h1>
            <p>Period: ${start_date} to ${end_date} | Generated on ${new Date().toLocaleDateString('en-IN')}</p>
          </div>
        </div>
        
        <table>
          <thead>
            <tr>
              <th style="width:25%;">Worker Name</th>
              <th style="width:20%;">Wage Profile</th>
              <th class="text-center">Present Days</th>
              <th class="text-center">Half Days</th>
              <th class="text-center">Absent Days</th>
              <th>Calculated Earnings</th>
              <th>Amount Paid</th>
              <th>Outstanding Balance</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHTML}
            <tr class="total-row">
              <td colspan="5">TOTAL</td>
              <td class="text-right">₹${grandEarnings.toLocaleString('en-IN')}</td>
              <td class="text-right" style="color:#16a34a;">₹${grandPaid.toLocaleString('en-IN')}</td>
              <td class="text-right ${grandOutstanding > 0 ? 'text-danger' : ''}">₹${grandOutstanding.toLocaleString('en-IN')}</td>
            </tr>
          </tbody>
        </table>

        <div style="margin-top:40px; display:flex; justify-content:space-between; font-size:12px; color:#64748b;">
          <div>Verified true and correct by Vinod.</div>
          <div>Shree Balaji Traders ERP Systems</div>
        </div>

        <script>
          window.onload = function() {
            window.print();
          }
        </script>
      </body>
      </html>
    `;

    res.send(html);
  } catch (error) {
    console.error('Error generating attendance PDF page:', error.message);
    res.status(500).send('Internal server error generating attendance PDF.');
  }
});

// 5. GET /api/reports/audit-logs - Admin only
router.get('/audit-logs', authenticateToken, authorizeRoles('admin'), async (req, res) => {
  try {
    const query = `
      SELECT a.*, u.full_name as user_full_name 
      FROM audit_logs a
      LEFT JOIN users u ON a.user_id = u.id
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT 200
    `;
    const result = await pool.query(query);
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching audit logs:', error.message);
    res.status(500).json({ error: 'Internal server error fetching audit logs.' });
  }
});

// 6. GET /api/reports/projects/:id/pdf - Admin only
// Renders a beautiful print-friendly project audit report HTML
router.get('/projects/:id/pdf', authenticateToken, authorizeRoles('admin'), async (req, res) => {
  const { id } = req.params;
  try {
    // 1. Fetch project details
    const projRes = await pool.query('SELECT * FROM projects WHERE id = $1', [id]);
    if (projRes.rows.length === 0) {
      return res.status(404).send('Project not found.');
    }
    const project = projRes.rows[0];

    // 2. Fetch direct expenses breakdown & list
    const expensesSumRes = await pool.query(
      'SELECT COALESCE(SUM(amount), 0) as total FROM expenses WHERE project_id = $1',
      [id]
    );
    const directExpenses = parseFloat(expensesSumRes.rows[0].total);

    const expensesListRes = await pool.query(
      'SELECT expense_date, category, description, amount FROM expenses WHERE project_id = $1 ORDER BY expense_date DESC, id DESC',
      [id]
    );

    // 3. Fetch materials consumption
    const materialsSumRes = await pool.query(
      "SELECT COALESCE(SUM(cost), 0) as total FROM material_logs WHERE project_id = $1 AND log_type = 'consumption'",
      [id]
    );
    const materialCosts = parseFloat(materialsSumRes.rows[0].total);

    const materialsListRes = await pool.query(
      `SELECT 
        m.name as material_name,
        m.unit,
        SUM(ml.quantity) as total_quantity,
        SUM(ml.cost) as total_cost
      FROM material_logs ml
      JOIN materials m ON ml.material_id = m.id
      WHERE ml.project_id = $1 AND ml.log_type = 'consumption'
      GROUP BY m.id, m.name, m.unit
      ORDER BY m.name ASC`,
      [id]
    );

    // 4. Fetch labor costs
    const laborSumRes = await pool.query(
      `SELECT COALESCE(SUM(
        CASE 
          WHEN a.status = 'present' AND w.wage_type = 'daily_wage' THEN w.wage_rate
          WHEN a.status = 'half_day' AND w.wage_type = 'daily_wage' THEN w.wage_rate * 0.5
          WHEN a.status = 'present' AND w.wage_type = 'monthly_salaried' THEN w.wage_rate / 30.0
          WHEN a.status = 'half_day' AND w.wage_type = 'monthly_salaried' THEN (w.wage_rate / 30.0) * 0.5
          ELSE 0 
        END
      ), 0) as total
      FROM attendance a
      JOIN workers w ON a.worker_id = w.id
      WHERE a.project_id = $1`,
      [id]
    );
    const laborCosts = parseFloat(laborSumRes.rows[0].total);

    const laborListRes = await pool.query(
      `SELECT 
        w.full_name,
        w.wage_type,
        w.wage_rate,
        COUNT(CASE WHEN a.status = 'present' THEN 1 END) as present_days,
        COUNT(CASE WHEN a.status = 'half_day' THEN 1 END) as half_days,
        COUNT(CASE WHEN a.status = 'absent' THEN 1 END) as absent_days,
        SUM(
          CASE 
            WHEN a.status = 'present' AND w.wage_type = 'daily_wage' THEN w.wage_rate
            WHEN a.status = 'half_day' AND w.wage_type = 'daily_wage' THEN w.wage_rate * 0.5
            WHEN a.status = 'present' AND w.wage_type = 'monthly_salaried' THEN w.wage_rate / 30.0
            WHEN a.status = 'half_day' AND w.wage_type = 'monthly_salaried' THEN (w.wage_rate / 30.0) * 0.5
            ELSE 0 
          END
        ) as worker_total_cost
      FROM attendance a
      JOIN workers w ON a.worker_id = w.id
      WHERE a.project_id = $1
      GROUP BY w.id, w.full_name, w.wage_type, w.wage_rate
      ORDER BY w.full_name ASC`,
      [id]
    );

    // 5. Fetch government billing
    const billedSumRes = await pool.query(
      'SELECT COALESCE(SUM(gross_amount), 0) as total FROM bills WHERE project_id = $1',
      [id]
    );
    const totalBilled = parseFloat(billedSumRes.rows[0].total);

    const receivedSumRes = await pool.query(
      "SELECT COALESCE(SUM(net_amount_received), 0) as total FROM bills WHERE project_id = $1 AND status = 'paid'",
      [id]
    );
    const totalReceived = parseFloat(receivedSumRes.rows[0].total);

    const billsListRes = await pool.query(
      'SELECT bill_number, gross_amount, net_amount_received, status, submitted_date, payment_date, transaction_ref FROM bills WHERE project_id = $1 ORDER BY submitted_date DESC, id DESC',
      [id]
    );

    const totalCost = directExpenses + materialCosts + laborCosts;
    const netProfit = parseFloat(project.contract_value) - totalCost;
    const profitMargin = parseFloat(project.contract_value) > 0 ? (netProfit / parseFloat(project.contract_value)) * 100 : 0;

    let laborRows = '';
    laborListRes.rows.forEach(r => {
      const rateLabel = r.wage_type === 'monthly_salaried' ? `₹${parseFloat(r.wage_rate).toLocaleString('en-IN')}/mo` : `₹${parseFloat(r.wage_rate).toLocaleString('en-IN')}/day`;
      laborRows += `
        <tr>
          <td><strong>${r.full_name}</strong></td>
          <td>${r.wage_type.replace('_', ' ')} (${rateLabel})</td>
          <td class="text-center text-success">${r.present_days}</td>
          <td class="text-center text-warning">${r.half_days}</td>
          <td class="text-center text-danger">${r.absent_days}</td>
          <td class="text-right font-medium">₹${parseFloat(r.worker_total_cost).toLocaleString('en-IN')}</td>
        </tr>
      `;
    });

    let materialRows = '';
    materialsListRes.rows.forEach(r => {
      materialRows += `
        <tr>
          <td><strong>${r.material_name}</strong></td>
          <td class="text-center">${parseFloat(r.total_quantity).toLocaleString('en-IN')} ${r.unit}</td>
          <td class="text-right font-medium">₹${parseFloat(r.total_cost).toLocaleString('en-IN')}</td>
        </tr>
      `;
    });

    let expenseRows = '';
    expensesListRes.rows.forEach(r => {
      const dateStr = r.expense_date ? new Date(r.expense_date).toLocaleDateString('en-IN') : '--';
      expenseRows += `
        <tr>
          <td>${dateStr}</td>
          <td><span class="badge category-${r.category}">${r.category}</span></td>
          <td>${r.description || '--'}</td>
          <td class="text-right font-medium">₹${parseFloat(r.amount).toLocaleString('en-IN')}</td>
        </tr>
      `;
    });

    let billRows = '';
    billsListRes.rows.forEach(r => {
      const subDate = r.submitted_date ? new Date(r.submitted_date).toLocaleDateString('en-IN') : '--';
      const payDate = r.payment_date ? new Date(r.payment_date).toLocaleDateString('en-IN') : '--';
      billRows += `
        <tr>
          <td><strong>${r.bill_number}</strong></td>
          <td class="text-right">₹${parseFloat(r.gross_amount).toLocaleString('en-IN')}</td>
          <td class="text-right text-success">₹${parseFloat(r.net_amount_received).toLocaleString('en-IN')}</td>
          <td class="text-center"><span class="badge status-${r.status}">${r.status}</span></td>
          <td class="text-center">${subDate}</td>
          <td class="text-center">${payDate}</td>
          <td>${r.transaction_ref || '--'}</td>
        </tr>
      `;
    });

    const html = `
      <!DOCTYPE html>
      <html>
      <head>
        <title>Project Expenditure Report - ${project.name}</title>
        <style>
          body {
            font-family: 'Inter', system-ui, -apple-system, sans-serif;
            margin: 40px;
            color: #0f172a;
            background: #fff;
            line-height: 1.5;
          }
          .header-container {
            border-bottom: 3px solid #0f172a;
            padding-bottom: 15px;
            margin-bottom: 30px;
            display: flex;
            justify-content: space-between;
            align-items: flex-end;
          }
          .company-details h1 {
            font-size: 26px;
            font-weight: 800;
            color: #0f172a;
            margin: 0;
            letter-spacing: -0.5px;
          }
          .company-details p {
            margin: 4px 0 0;
            font-size: 13px;
            color: #475569;
          }
          .report-title {
            text-align: right;
          }
          .report-title h2 {
            margin: 0;
            font-size: 20px;
            color: #0d9488;
            font-weight: 700;
          }
          .report-title p {
            margin: 4px 0 0;
            font-size: 12px;
            color: #64748b;
          }
          .grid-info {
            display: grid;
            grid-template-columns: 1fr 1.5fr;
            gap: 40px;
            margin-bottom: 30px;
          }
          .project-meta {
            background-color: #f8fafc;
            border: 1px solid #e2e8f0;
            border-radius: 8px;
            padding: 16px;
          }
          .project-meta h3 {
            margin-top: 0;
            margin-bottom: 12px;
            font-size: 16px;
            border-bottom: 1px solid #e2e8f0;
            padding-bottom: 8px;
            color: #1e293b;
          }
          .meta-item {
            margin-bottom: 8px;
            font-size: 13.5px;
          }
          .meta-label {
            font-weight: 600;
            color: #475569;
            width: 130px;
            display: inline-block;
          }
          .meta-value {
            color: #0f172a;
          }
          .kpi-container {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 16px;
          }
          .kpi-card {
            border: 1px solid #e2e8f0;
            border-radius: 8px;
            padding: 16px;
            display: flex;
            flex-direction: column;
            justify-content: center;
          }
          .kpi-card.profit {
            background-color: #f0fdf4;
            border-color: #bbf7d0;
          }
          .kpi-card.loss {
            background-color: #fef2f2;
            border-color: #fca5a5;
          }
          .kpi-label {
            font-size: 11px;
            font-weight: 600;
            text-transform: uppercase;
            color: #64748b;
            margin-bottom: 4px;
          }
          .kpi-value {
            font-size: 22px;
            font-weight: 800;
            color: #0f172a;
          }
          .section-title {
            font-size: 15px;
            font-weight: 700;
            color: #0f172a;
            border-bottom: 2px solid #e2e8f0;
            padding-bottom: 6px;
            margin-top: 30px;
            margin-bottom: 12px;
            text-transform: uppercase;
            letter-spacing: 0.5px;
            display: flex;
            justify-content: space-between;
            align-items: center;
          }
          .section-subtotal {
            font-size: 13px;
            font-weight: 700;
            color: #475569;
          }
          table {
            width: 100%;
            border-collapse: collapse;
            margin-bottom: 20px;
          }
          th {
            background-color: #f1f5f9;
            color: #475569;
            font-weight: 600;
            text-align: left;
            padding: 8px 10px;
            border-bottom: 1px solid #cbd5e1;
            font-size: 11px;
            text-transform: uppercase;
          }
          td {
            padding: 8px 10px;
            border-bottom: 1px solid #e2e8f0;
            font-size: 12.5px;
            color: #334155;
          }
          .text-right { text-align: right; }
          .text-center { text-align: center; }
          .text-success { color: #16a34a; }
          .text-warning { color: #d97706; }
          .text-danger { color: #dc2626; }
          .font-medium { font-weight: 500; }
          .badge {
            display: inline-block;
            padding: 2px 6px;
            font-size: 10.5px;
            font-weight: 500;
            border-radius: 4px;
            text-transform: uppercase;
          }
          .badge.status-completed { background-color: #dcfce7; color: #15803d; }
          .badge.status-in_progress { background-color: #e0f2fe; color: #0369a1; }
          .badge.status-planning { background-color: #f1f5f9; color: #475569; }
          .badge.status-paused { background-color: #fef3c7; color: #b45309; }
          
          .badge.status-submitted { background-color: #f1f5f9; color: #475569; }
          .badge.status-approved { background-color: #e0f2fe; color: #0369a1; }
          .badge.status-paid { background-color: #dcfce7; color: #15803d; }
          
          .badge.category-fuel { background-color: #fee2e2; color: #991b1b; }
          .badge.category-food { background-color: #ffedd5; color: #9a3412; }
          .badge.category-machinery { background-color: #e0f2fe; color: #075985; }
          .badge.category-rent { background-color: #f3e8ff; color: #6b21a8; }
          .badge.category-misc { background-color: #f1f5f9; color: #475569; }
          
          @media print {
            body { margin: 15px; font-size: 11px; }
            .no-print { display: none; }
            tr { page-break-inside: avoid; }
            .section-title { margin-top: 20px; }
          }
        </style>
      </head>
      <body>
        <div class="header-container">
          <div class="company-details">
            <h1>SHREE BALAJI TRADERS</h1>
            <p>Government Contractors & General Merchants | Project ERP System</p>
          </div>
          <div class="report-title">
            <h2>Project Expenditure Audit</h2>
            <p>Generated on ${new Date().toLocaleDateString('en-IN')}</p>
          </div>
        </div>

        <div class="grid-info">
          <div class="project-meta">
            <h3>Project Details</h3>
            <div class="meta-item"><span class="meta-label">Project Name:</span><span class="meta-value"><strong>${project.name}</strong></span></div>
            <div class="meta-item"><span class="meta-label">Status:</span><span class="meta-value"><span class="badge status-${project.status}">${project.status.replace('_', ' ')}</span></span></div>
            <div class="meta-item"><span class="meta-label">Start Date:</span><span class="meta-value">${project.start_date ? new Date(project.start_date).toLocaleDateString('en-IN') : '--'}</span></div>
            <div class="meta-item"><span class="meta-label">End Date:</span><span class="meta-value">${project.end_date ? new Date(project.end_date).toLocaleDateString('en-IN') : '--'}</span></div>
            <div class="meta-item"><span class="meta-label">Description:</span><span class="meta-value">${project.description || 'No description provided.'}</span></div>
          </div>

          <div class="kpi-container">
            <div class="kpi-card">
              <span class="kpi-label">Contract Value</span>
              <span class="kpi-value">₹${parseFloat(project.contract_value).toLocaleString('en-IN')}</span>
            </div>
            <div class="kpi-card">
              <span class="kpi-label">Total Expenditure</span>
              <span class="kpi-value" style="color: #b91c1c;">₹${totalCost.toLocaleString('en-IN')}</span>
            </div>
            <div class="kpi-card ${netProfit >= 0 ? 'profit' : 'loss'}">
              <span class="kpi-label">Net Profit/Loss Balance</span>
              <span class="kpi-value" style="color: ${netProfit >= 0 ? '#16a34a' : '#b91c1c'};">
                ₹${netProfit.toLocaleString('en-IN')}
              </span>
            </div>
            <div class="kpi-card ${netProfit >= 0 ? 'profit' : 'loss'}">
              <span class="kpi-label">Estimated Profit Margin</span>
              <span class="kpi-value" style="color: ${netProfit >= 0 ? '#16a34a' : '#b91c1c'};">
                ${profitMargin.toFixed(2)}%
              </span>
            </div>
          </div>
        </div>

        <div class="section-title">
          <span>1. Labor & Workforce Wages</span>
          <span class="section-subtotal">Subtotal: ₹${laborCosts.toLocaleString('en-IN')}</span>
        </div>
        <table>
          <thead>
            <tr>
              <th>Worker Name</th>
              <th>Wage Profile</th>
              <th class="text-center">Present Days</th>
              <th class="text-center">Half Days</th>
              <th class="text-center">Absent Days</th>
              <th class="text-right">Total Accrued Cost</th>
            </tr>
          </thead>
          <tbody>
            ${laborRows || '<tr><td colspan="6" class="text-center" style="color:#64748b;">No workers tracked for this project.</td></tr>'}
          </tbody>
        </table>

        <div class="section-title">
          <span>2. Material Stock Consumption</span>
          <span class="section-subtotal">Subtotal: ₹${materialCosts.toLocaleString('en-IN')}</span>
        </div>
        <table>
          <thead>
            <tr>
              <th>Material Name</th>
              <th class="text-center">Total Quantity Consumed</th>
              <th class="text-right">Total Cost</th>
            </tr>
          </thead>
          <tbody>
            ${materialRows || '<tr><td colspan="3" class="text-center" style="color:#64748b;">No material consumption records found.</td></tr>'}
          </tbody>
        </table>

        <div class="section-title">
          <span>3. Direct Operational Expenses</span>
          <span class="section-subtotal">Subtotal: ₹${directExpenses.toLocaleString('en-IN')}</span>
        </div>
        <table>
          <thead>
            <tr>
              <th style="width: 15%;">Expense Date</th>
              <th style="width: 15%;">Category</th>
              <th>Description</th>
              <th class="text-right" style="width: 20%;">Amount</th>
            </tr>
          </thead>
          <tbody>
            ${expenseRows || '<tr><td colspan="4" class="text-center" style="color:#64748b;">No direct operational expenses recorded.</td></tr>'}
          </tbody>
        </table>

        <div class="section-title">
          <span>4. Government Billing & Payments Received</span>
          <span class="section-subtotal">Gross Billed: ₹${totalBilled.toLocaleString('en-IN')} | Net Received: ₹${totalReceived.toLocaleString('en-IN')}</span>
        </div>
        <table>
          <thead>
            <tr>
              <th>Bill Number</th>
              <th class="text-right">Gross Amount</th>
              <th class="text-right">Net Received</th>
              <th class="text-center">Status</th>
              <th class="text-center">Submitted Date</th>
              <th class="text-center">Payment Date</th>
              <th>Transaction Ref</th>
            </tr>
          </thead>
          <tbody>
            ${billRows || '<tr><td colspan="7" class="text-center" style="color:#64748b;">No government billing entries found.</td></tr>'}
          </tbody>
        </table>

        <div style="margin-top:60px; display:flex; justify-content:space-between; font-size:12px; color:#64748b;">
          <div>Certified true and correct by Vinod.</div>
          <div>Shree Balaji Traders Project ERP Audit Portal</div>
        </div>

        <script>
          window.onload = function() {
            window.print();
          }
        </script>
      </body>
      </html>
    `;
    
    res.send(html);
  } catch (error) {
    console.error('Error generating project PDF report:', error.message);
    res.status(500).send('Internal server error generating project PDF report.');
  }
});

// 7. GET /api/reports/projects/:id/csv - Admin only
// Generates a comprehensive structured CSV file for spreadsheet import
router.get('/projects/:id/csv', authenticateToken, authorizeRoles('admin'), async (req, res) => {
  const { id } = req.params;
  try {
    // 1. Fetch project details
    const projRes = await pool.query('SELECT * FROM projects WHERE id = $1', [id]);
    if (projRes.rows.length === 0) {
      return res.status(404).send('Project not found.');
    }
    const project = projRes.rows[0];

    // 2. Fetch direct expenses breakdown & list
    const expensesSumRes = await pool.query(
      'SELECT COALESCE(SUM(amount), 0) as total FROM expenses WHERE project_id = $1',
      [id]
    );
    const directExpenses = parseFloat(expensesSumRes.rows[0].total);
    const expensesListRes = await pool.query(
      'SELECT expense_date, category, description, amount FROM expenses WHERE project_id = $1 ORDER BY expense_date DESC, id DESC',
      [id]
    );

    // 3. Fetch materials consumption
    const materialsSumRes = await pool.query(
      "SELECT COALESCE(SUM(cost), 0) as total FROM material_logs WHERE project_id = $1 AND log_type = 'consumption'",
      [id]
    );
    const materialCosts = parseFloat(materialsSumRes.rows[0].total);
    const materialsListRes = await pool.query(
      `SELECT 
        m.name as material_name,
        m.unit,
        SUM(ml.quantity) as total_quantity,
        SUM(ml.cost) as total_cost
      FROM material_logs ml
      JOIN materials m ON ml.material_id = m.id
      WHERE ml.project_id = $1 AND ml.log_type = 'consumption'
      GROUP BY m.id, m.name, m.unit
      ORDER BY m.name ASC`,
      [id]
    );

    // 4. Fetch labor costs
    const laborSumRes = await pool.query(
      `SELECT COALESCE(SUM(
        CASE 
          WHEN a.status = 'present' AND w.wage_type = 'daily_wage' THEN w.wage_rate
          WHEN a.status = 'half_day' AND w.wage_type = 'daily_wage' THEN w.wage_rate * 0.5
          WHEN a.status = 'present' AND w.wage_type = 'monthly_salaried' THEN w.wage_rate / 30.0
          WHEN a.status = 'half_day' AND w.wage_type = 'monthly_salaried' THEN (w.wage_rate / 30.0) * 0.5
          ELSE 0 
        END
      ), 0) as total
      FROM attendance a
      JOIN workers w ON a.worker_id = w.id
      WHERE a.project_id = $1`,
      [id]
    );
    const laborCosts = parseFloat(laborSumRes.rows[0].total);
    const laborListRes = await pool.query(
      `SELECT 
        w.full_name,
        w.wage_type,
        w.wage_rate,
        COUNT(CASE WHEN a.status = 'present' THEN 1 END) as present_days,
        COUNT(CASE WHEN a.status = 'half_day' THEN 1 END) as half_days,
        COUNT(CASE WHEN a.status = 'absent' THEN 1 END) as absent_days,
        SUM(
          CASE 
            WHEN a.status = 'present' AND w.wage_type = 'daily_wage' THEN w.wage_rate
            WHEN a.status = 'half_day' AND w.wage_type = 'daily_wage' THEN w.wage_rate * 0.5
            WHEN a.status = 'present' AND w.wage_type = 'monthly_salaried' THEN w.wage_rate / 30.0
            WHEN a.status = 'half_day' AND w.wage_type = 'monthly_salaried' THEN (w.wage_rate / 30.0) * 0.5
            ELSE 0 
          END
        ) as worker_total_cost
      FROM attendance a
      JOIN workers w ON a.worker_id = w.id
      WHERE a.project_id = $1
      GROUP BY w.id, w.full_name, w.wage_type, w.wage_rate
      ORDER BY w.full_name ASC`,
      [id]
    );

    // 5. Fetch government billing
    const billedSumRes = await pool.query(
      'SELECT COALESCE(SUM(gross_amount), 0) as total FROM bills WHERE project_id = $1',
      [id]
    );
    const totalBilled = parseFloat(billedSumRes.rows[0].total);
    const receivedSumRes = await pool.query(
      "SELECT COALESCE(SUM(net_amount_received), 0) as total FROM bills WHERE project_id = $1 AND status = 'paid'",
      [id]
    );
    const totalReceived = parseFloat(receivedSumRes.rows[0].total);
    const billsListRes = await pool.query(
      'SELECT bill_number, gross_amount, net_amount_received, status, submitted_date, payment_date, transaction_ref FROM bills WHERE project_id = $1 ORDER BY submitted_date DESC, id DESC',
      [id]
    );

    const totalCost = directExpenses + materialCosts + laborCosts;
    const netProfit = parseFloat(project.contract_value) - totalCost;
    const profitMargin = parseFloat(project.contract_value) > 0 ? (netProfit / parseFloat(project.contract_value)) * 100 : 0;

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="project-audit-report-${project.name.replace(/[^a-zA-Z0-9]/g, '_')}.csv"`);

    let csv = `PROJECT EXPENDITURE & AUDIT REPORT\n`;
    csv += `Project Name,"${project.name.replace(/"/g, '""')}"\n`;
    csv += `Description,"${(project.description || '').replace(/"/g, '""')}"\n`;
    csv += `Status,${project.status}\n`;
    csv += `Start Date,${project.start_date ? new Date(project.start_date).toLocaleDateString('en-IN') : '--'}\n`;
    csv += `End Date,${project.end_date ? new Date(project.end_date).toLocaleDateString('en-IN') : '--'}\n`;
    csv += `Contract Value (INR),${project.contract_value}\n`;
    csv += `Total Expenditure (INR),${totalCost}\n`;
    csv += `Net Profit/Loss Balance (INR),${netProfit}\n`;
    csv += `Estimated Profit Margin,${profitMargin.toFixed(2)}%\n`;
    csv += `Total Billed (INR),${totalBilled}\n`;
    csv += `Total Received (INR),${totalReceived}\n\n`;

    csv += `=== 1. LABOR EXPENDITURE ===\n`;
    csv += `Worker Name,Wage Profile,Present Days,Half Days,Absent Days,Total Wages Earned (INR)\n`;
    laborListRes.rows.forEach(r => {
      const rateLabel = r.wage_type === 'monthly_salaried' ? `${r.wage_rate}/mo` : `${r.wage_rate}/day`;
      csv += `"${r.full_name.replace(/"/g, '""')}","${r.wage_type.replace('_', ' ')} (${rateLabel})",${r.present_days},${r.half_days},${r.absent_days},${r.worker_total_cost}\n`;
    });
    csv += `Labor Subtotal,,,,,${laborCosts}\n\n`;

    csv += `=== 2. MATERIAL STOCK CONSUMPTION ===\n`;
    csv += `Material Name,Quantity Consumed,Unit,Total Consumption Cost (INR)\n`;
    materialsListRes.rows.forEach(r => {
      csv += `"${r.material_name.replace(/"/g, '""')}",${r.total_quantity},"${r.unit}",${r.total_cost}\n`;
    });
    csv += `Material Subtotal,,,${materialCosts}\n\n`;

    csv += `=== 3. DIRECT OPERATIONAL EXPENSES ===\n`;
    csv += `Expense Date,Category,Description,Amount (INR)\n`;
    expensesListRes.rows.forEach(r => {
      const dateStr = r.expense_date ? new Date(r.expense_date).toLocaleDateString('en-IN') : '--';
      csv += `"${dateStr}","${r.category}","${(r.description || '').replace(/"/g, '""')}",${r.amount}\n`;
    });
    csv += `Direct Expenses Subtotal,,,${directExpenses}\n\n`;

    csv += `=== 4. GOVERNMENT BILLING & PAYMENTS ===\n`;
    csv += `Bill Number,Gross Amount (INR),Net Received (INR),Status,Submitted Date,Payment Date,Transaction Ref\n`;
    billsListRes.rows.forEach(r => {
      const subDate = r.submitted_date ? new Date(r.submitted_date).toLocaleDateString('en-IN') : '--';
      const payDate = r.payment_date ? new Date(r.payment_date).toLocaleDateString('en-IN') : '--';
      csv += `"${r.bill_number.replace(/"/g, '""')}",${r.gross_amount},${r.net_amount_received},"${r.status}","${subDate}","${payDate}","${(r.transaction_ref || '').replace(/"/g, '""')}"\n`;
    });
    csv += `Billing Totals,${totalBilled},${totalReceived}\n`;

    res.send(csv);
  } catch (error) {
    console.error('Error generating project CSV report:', error.message);
    res.status(500).send('Internal server error exporting project CSV report.');
  }
});

// 8. GET /api/reports/projects/all/pdf - Admin only
// Generates a consolidated PDF audit of all existing projects
router.get('/projects/all/pdf', authenticateToken, authorizeRoles('admin'), async (req, res) => {
  try {
    const projectsRes = await pool.query('SELECT * FROM projects ORDER BY id DESC');
    const projects = projectsRes.rows;

    let consolidatedHTML = '';

    for (const project of projects) {
      const id = project.id;
      
      // Fetch details for this project
      const expensesSumRes = await pool.query(
        'SELECT COALESCE(SUM(amount), 0) as total FROM expenses WHERE project_id = $1',
        [id]
      );
      const directExpenses = parseFloat(expensesSumRes.rows[0].total);

      const expensesListRes = await pool.query(
        'SELECT expense_date, category, description, amount FROM expenses WHERE project_id = $1 ORDER BY expense_date DESC, id DESC',
        [id]
      );

      const materialsSumRes = await pool.query(
        "SELECT COALESCE(SUM(cost), 0) as total FROM material_logs WHERE project_id = $1 AND log_type = 'consumption'",
        [id]
      );
      const materialCosts = parseFloat(materialsSumRes.rows[0].total);

      const materialsListRes = await pool.query(
        `SELECT 
          m.name as material_name,
          m.unit,
          SUM(ml.quantity) as total_quantity,
          SUM(ml.cost) as total_cost
        FROM material_logs ml
        JOIN materials m ON ml.material_id = m.id
        WHERE ml.project_id = $1 AND ml.log_type = 'consumption'
        GROUP BY m.id, m.name, m.unit
        ORDER BY m.name ASC`,
        [id]
      );

      const laborSumRes = await pool.query(
        `SELECT COALESCE(SUM(
          CASE 
            WHEN a.status = 'present' AND w.wage_type = 'daily_wage' THEN w.wage_rate
            WHEN a.status = 'half_day' AND w.wage_type = 'daily_wage' THEN w.wage_rate * 0.5
            WHEN a.status = 'present' AND w.wage_type = 'monthly_salaried' THEN w.wage_rate / 30.0
            WHEN a.status = 'half_day' AND w.wage_type = 'monthly_salaried' THEN (w.wage_rate / 30.0) * 0.5
            ELSE 0 
          END
        ), 0) as total
        FROM attendance a
        JOIN workers w ON a.worker_id = w.id
        WHERE a.project_id = $1`,
        [id]
      );
      const laborCosts = parseFloat(laborSumRes.rows[0].total);

      const laborListRes = await pool.query(
        `SELECT 
          w.full_name,
          w.wage_type,
          w.wage_rate,
          COUNT(CASE WHEN a.status = 'present' THEN 1 END) as present_days,
          COUNT(CASE WHEN a.status = 'half_day' THEN 1 END) as half_days,
          COUNT(CASE WHEN a.status = 'absent' THEN 1 END) as absent_days,
          SUM(
            CASE 
              WHEN a.status = 'present' AND w.wage_type = 'daily_wage' THEN w.wage_rate
              WHEN a.status = 'half_day' AND w.wage_type = 'daily_wage' THEN w.wage_rate * 0.5
              WHEN a.status = 'present' AND w.wage_type = 'monthly_salaried' THEN w.wage_rate / 30.0
              WHEN a.status = 'half_day' AND w.wage_type = 'monthly_salaried' THEN (w.wage_rate / 30.0) * 0.5
              ELSE 0 
            END
          ) as worker_total_cost
        FROM attendance a
        JOIN workers w ON a.worker_id = w.id
        WHERE a.project_id = $1
        GROUP BY w.id, w.full_name, w.wage_type, w.wage_rate
        ORDER BY w.full_name ASC`,
        [id]
      );

      const billedSumRes = await pool.query(
        'SELECT COALESCE(SUM(gross_amount), 0) as total FROM bills WHERE project_id = $1',
        [id]
      );
      const totalBilled = parseFloat(billedSumRes.rows[0].total);

      const receivedSumRes = await pool.query(
        "SELECT COALESCE(SUM(net_amount_received), 0) as total FROM bills WHERE project_id = $1 AND status = 'paid'",
        [id]
      );
      const totalReceived = parseFloat(receivedSumRes.rows[0].total);

      const billsListRes = await pool.query(
        'SELECT bill_number, gross_amount, net_amount_received, status, submitted_date, payment_date, transaction_ref FROM bills WHERE project_id = $1 ORDER BY submitted_date DESC, id DESC',
        [id]
      );

      const totalCost = directExpenses + materialCosts + laborCosts;
      const netProfit = parseFloat(project.contract_value) - totalCost;
      const profitMargin = parseFloat(project.contract_value) > 0 ? (netProfit / parseFloat(project.contract_value)) * 100 : 0;

      let laborRows = '';
      laborListRes.rows.forEach(r => {
        const rateLabel = r.wage_type === 'monthly_salaried' ? `₹${parseFloat(r.wage_rate).toLocaleString('en-IN')}/mo` : `₹${parseFloat(r.wage_rate).toLocaleString('en-IN')}/day`;
        laborRows += `
          <tr>
            <td><strong>${r.full_name}</strong></td>
            <td>${r.wage_type.replace('_', ' ')} (${rateLabel})</td>
            <td class="text-center text-success">${r.present_days}</td>
            <td class="text-center text-warning">${r.half_days}</td>
            <td class="text-center text-danger">${r.absent_days}</td>
            <td class="text-right font-medium">₹${parseFloat(r.worker_total_cost).toLocaleString('en-IN')}</td>
          </tr>
        `;
      });

      let materialRows = '';
      materialsListRes.rows.forEach(r => {
        materialRows += `
          <tr>
            <td><strong>${r.material_name}</strong></td>
            <td class="text-center">${parseFloat(r.total_quantity).toLocaleString('en-IN')} ${r.unit}</td>
            <td class="text-right font-medium">₹${parseFloat(r.total_cost).toLocaleString('en-IN')}</td>
          </tr>
        `;
      });

      let expenseRows = '';
      expensesListRes.rows.forEach(r => {
        const dateStr = r.expense_date ? new Date(r.expense_date).toLocaleDateString('en-IN') : '--';
        expenseRows += `
          <tr>
            <td>${dateStr}</td>
            <td><span class="badge category-${r.category}">${r.category}</span></td>
            <td>${r.description || '--'}</td>
            <td class="text-right font-medium">₹${parseFloat(r.amount).toLocaleString('en-IN')}</td>
          </tr>
        `;
      });

      let billRows = '';
      billsListRes.rows.forEach(r => {
        const subDate = r.submitted_date ? new Date(r.submitted_date).toLocaleDateString('en-IN') : '--';
        const payDate = r.payment_date ? new Date(r.payment_date).toLocaleDateString('en-IN') : '--';
        billRows += `
          <tr>
            <td><strong>${r.bill_number}</strong></td>
            <td class="text-right">₹${parseFloat(r.gross_amount).toLocaleString('en-IN')}</td>
            <td class="text-right text-success">₹${parseFloat(r.net_amount_received).toLocaleString('en-IN')}</td>
            <td class="text-center"><span class="badge status-${r.status}">${r.status}</span></td>
            <td class="text-center">${subDate}</td>
            <td class="text-center">${payDate}</td>
            <td>${r.transaction_ref || '--'}</td>
          </tr>
        `;
      });

      consolidatedHTML += `
        <div class="project-section" style="page-break-after: always; margin-bottom: 40px; border-bottom: 2px dashed #cbd5e1; padding-bottom: 40px;">
          <div class="grid-info">
            <div class="project-meta">
              <h3>Project Details</h3>
              <div class="meta-item"><span class="meta-label">Project Name:</span><span class="meta-value"><strong>${project.name}</strong></span></div>
              <div class="meta-item"><span class="meta-label">Status:</span><span class="meta-value"><span class="badge status-${project.status}">${project.status.replace('_', ' ')}</span></span></div>
              <div class="meta-item"><span class="meta-label">Start Date:</span><span class="meta-value">${project.start_date ? new Date(project.start_date).toLocaleDateString('en-IN') : '--'}</span></div>
              <div class="meta-item"><span class="meta-label">End Date:</span><span class="meta-value">${project.end_date ? new Date(project.end_date).toLocaleDateString('en-IN') : '--'}</span></div>
              <div class="meta-item"><span class="meta-label">Description:</span><span class="meta-value">${project.description || 'No description provided.'}</span></div>
            </div>

            <div class="kpi-container">
              <div class="kpi-card">
                <span class="kpi-label">Contract Value</span>
                <span class="kpi-value">₹${parseFloat(project.contract_value).toLocaleString('en-IN')}</span>
              </div>
              <div class="kpi-card">
                <span class="kpi-label">Total Expenditure</span>
                <span class="kpi-value" style="color: #b91c1c;">₹${totalCost.toLocaleString('en-IN')}</span>
              </div>
              <div class="kpi-card ${netProfit >= 0 ? 'profit' : 'loss'}">
                <span class="kpi-label">Net Profit/Loss Balance</span>
                <span class="kpi-value" style="color: ${netProfit >= 0 ? '#16a34a' : '#b91c1c'};">
                  ₹${netProfit.toLocaleString('en-IN')}
                </span>
              </div>
              <div class="kpi-card ${netProfit >= 0 ? 'profit' : 'loss'}">
                <span class="kpi-label">Estimated Profit Margin</span>
                <span class="kpi-value" style="color: ${netProfit >= 0 ? '#16a34a' : '#b91c1c'};">
                  ${profitMargin.toFixed(2)}%
                </span>
              </div>
            </div>
          </div>

          <div class="section-title">
            <span>1. Labor & Workforce Wages</span>
            <span class="section-subtotal">Subtotal: ₹${laborCosts.toLocaleString('en-IN')}</span>
          </div>
          <table>
            <thead>
              <tr>
                <th>Worker Name</th>
                <th>Wage Profile</th>
                <th class="text-center">Present Days</th>
                <th class="text-center">Half Days</th>
                <th class="text-center">Absent Days</th>
                <th class="text-right">Total Accrued Cost</th>
              </tr>
            </thead>
            <tbody>
              ${laborRows || '<tr><td colspan="6" class="text-center" style="color:#64748b;">No workers tracked for this project.</td></tr>'}
            </tbody>
          </table>

          <div class="section-title">
            <span>2. Material Stock Consumption</span>
            <span class="section-subtotal">Subtotal: ₹${materialCosts.toLocaleString('en-IN')}</span>
          </div>
          <table>
            <thead>
              <tr>
                <th>Material Name</th>
                <th class="text-center">Total Quantity Consumed</th>
                <th class="text-right">Total Cost</th>
              </tr>
            </thead>
            <tbody>
              ${materialRows || '<tr><td colspan="3" class="text-center" style="color:#64748b;">No material consumption records found.</td></tr>'}
            </tbody>
          </table>

          <div class="section-title">
            <span>3. Direct Operational Expenses</span>
            <span class="section-subtotal">Subtotal: ₹${directExpenses.toLocaleString('en-IN')}</span>
          </div>
          <table>
            <thead>
              <tr>
                <th style="width: 15%;">Expense Date</th>
                <th style="width: 15%;">Category</th>
                <th>Description</th>
                <th class="text-right" style="width: 20%;">Amount</th>
              </tr>
            </thead>
            <tbody>
              ${expenseRows || '<tr><td colspan="4" class="text-center" style="color:#64748b;">No direct operational expenses recorded.</td></tr>'}
            </tbody>
          </table>

          <div class="section-title">
            <span>4. Government Billing & Payments Received</span>
            <span class="section-subtotal">Gross Billed: ₹${totalBilled.toLocaleString('en-IN')} | Net Received: ₹${totalReceived.toLocaleString('en-IN')}</span>
          </div>
          <table>
            <thead>
              <tr>
                <th>Bill Number</th>
                <th class="text-right">Gross Amount</th>
                <th class="text-right">Net Received</th>
                <th class="text-center">Status</th>
                <th class="text-center">Submitted Date</th>
                <th class="text-center">Payment Date</th>
                <th>Transaction Ref</th>
              </tr>
            </thead>
            <tbody>
              ${billRows || '<tr><td colspan="7" class="text-center" style="color:#64748b;">No government billing entries found.</td></tr>'}
            </tbody>
          </table>
        </div>
      `;
    }

    const html = `
      <!DOCTYPE html>
      <html>
      <head>
        <title>Consolidated Project Audit Ledger - Shree Balaji Traders</title>
        <style>
          body {
            font-family: 'Inter', system-ui, -apple-system, sans-serif;
            margin: 40px;
            color: #0f172a;
            background: #fff;
            line-height: 1.5;
          }
          .header-container {
            border-bottom: 3px solid #0f172a;
            padding-bottom: 15px;
            margin-bottom: 30px;
            display: flex;
            justify-content: space-between;
            align-items: flex-end;
          }
          .company-details h1 {
            font-size: 26px;
            font-weight: 800;
            color: #0f172a;
            margin: 0;
            letter-spacing: -0.5px;
          }
          .company-details p {
            margin: 4px 0 0;
            font-size: 13px;
            color: #475569;
          }
          .report-title {
            text-align: right;
          }
          .report-title h2 {
            margin: 0;
            font-size: 20px;
            color: #0d9488;
            font-weight: 700;
          }
          .report-title p {
            margin: 4px 0 0;
            font-size: 12px;
            color: #64748b;
          }
          .grid-info {
            display: grid;
            grid-template-columns: 1fr 1.5fr;
            gap: 40px;
            margin-bottom: 30px;
          }
          .project-meta {
            background-color: #f8fafc;
            border: 1px solid #e2e8f0;
            border-radius: 8px;
            padding: 16px;
          }
          .project-meta h3 {
            margin-top: 0;
            margin-bottom: 12px;
            font-size: 16px;
            border-bottom: 1px solid #e2e8f0;
            padding-bottom: 8px;
            color: #1e293b;
          }
          .meta-item {
            margin-bottom: 8px;
            font-size: 13.5px;
          }
          .meta-label {
            font-weight: 600;
            color: #475569;
            width: 130px;
            display: inline-block;
          }
          .meta-value {
            color: #0f172a;
          }
          .kpi-container {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 16px;
          }
          .kpi-card {
            border: 1px solid #e2e8f0;
            border-radius: 8px;
            padding: 16px;
            display: flex;
            flex-direction: column;
            justify-content: center;
          }
          .kpi-card.profit {
            background-color: #f0fdf4;
            border-color: #bbf7d0;
          }
          .kpi-card.loss {
            background-color: #fef2f2;
            border-color: #fca5a5;
          }
          .kpi-label {
            font-size: 11px;
            font-weight: 600;
            text-transform: uppercase;
            color: #64748b;
            margin-bottom: 4px;
          }
          .kpi-value {
            font-size: 22px;
            font-weight: 800;
            color: #0f172a;
          }
          .section-title {
            font-size: 15px;
            font-weight: 700;
            color: #0f172a;
            border-bottom: 2px solid #e2e8f0;
            padding-bottom: 6px;
            margin-top: 30px;
            margin-bottom: 12px;
            text-transform: uppercase;
            letter-spacing: 0.5px;
            display: flex;
            justify-content: space-between;
            align-items: center;
          }
          .section-subtotal {
            font-size: 13px;
            font-weight: 700;
            color: #475569;
          }
          table {
            width: 100%;
            border-collapse: collapse;
            margin-bottom: 20px;
          }
          th {
            background-color: #f1f5f9;
            color: #475569;
            font-weight: 600;
            text-align: left;
            padding: 8px 10px;
            border-bottom: 1px solid #cbd5e1;
            font-size: 11px;
            text-transform: uppercase;
          }
          td {
            padding: 8px 10px;
            border-bottom: 1px solid #e2e8f0;
            font-size: 12.5px;
            color: #334155;
          }
          .text-right { text-align: right; }
          .text-center { text-align: center; }
          .text-success { color: #16a34a; }
          .text-warning { color: #d97706; }
          .text-danger { color: #dc2626; }
          .font-medium { font-weight: 500; }
          .badge {
            display: inline-block;
            padding: 2px 6px;
            font-size: 10.5px;
            font-weight: 500;
            border-radius: 4px;
            text-transform: uppercase;
          }
          .badge.status-completed { background-color: #dcfce7; color: #15803d; }
          .badge.status-in_progress { background-color: #e0f2fe; color: #0369a1; }
          .badge.status-planning { background-color: #f1f5f9; color: #475569; }
          .badge.status-paused { background-color: #fef3c7; color: #b45309; }
          
          .badge.status-submitted { background-color: #f1f5f9; color: #475569; }
          .badge.status-approved { background-color: #e0f2fe; color: #0369a1; }
          .badge.status-paid { background-color: #dcfce7; color: #15803d; }
          
          .badge.category-fuel { background-color: #fee2e2; color: #991b1b; }
          .badge.category-food { background-color: #ffedd5; color: #9a3412; }
          .badge.category-machinery { background-color: #e0f2fe; color: #075985; }
          .badge.category-rent { background-color: #f3e8ff; color: #6b21a8; }
          .badge.category-misc { background-color: #f1f5f9; color: #475569; }
          
          @media print {
            body { margin: 15px; font-size: 11px; }
            .no-print { display: none; }
            tr { page-break-inside: avoid; }
            .section-title { margin-top: 20px; }
          }
        </style>
      </head>
      <body>
        <div class="header-container">
          <div class="company-details">
            <h1>SHREE BALAJI TRADERS</h1>
            <p>Government Contractors & General Merchants | Project ERP System</p>
          </div>
          <div class="report-title">
            <h2>Consolidated Project Expenditures</h2>
            <p>Generated on ${new Date().toLocaleDateString('en-IN')}</p>
          </div>
        </div>

        ${consolidatedHTML || '<div style="text-align:center; padding: 40px; color: #64748b;">No projects found in the system.</div>'}

        <div style="margin-top:60px; display:flex; justify-content:space-between; font-size:12px; color:#64748b; page-break-inside: avoid;">
          <div>Certified true and correct by Vinod.</div>
          <div>Shree Balaji Traders Project ERP Audit Portal</div>
        </div>

        <script>
          window.onload = function() {
            window.print();
          }
        </script>
      </body>
      </html>
    `;

    res.send(html);
  } catch (error) {
    console.error('Error generating consolidated project PDF report:', error.message);
    res.status(500).send('Internal server error generating consolidated project PDF report.');
  }
});

// 9. GET /api/reports/projects/all/csv - Admin only
// Generates a comprehensive consolidated CSV file containing all project details sequentially
router.get('/projects/all/csv', authenticateToken, authorizeRoles('admin'), async (req, res) => {
  try {
    const projectsRes = await pool.query('SELECT * FROM projects ORDER BY id DESC');
    const projects = projectsRes.rows;

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="consolidated-projects-expenditures-${new Date().toISOString().split('T')[0]}.csv"`);

    let csv = `CONSOLIDATED PROJECTS EXPENDITURE & AUDIT REPORT\n`;
    csv += `Generated on,${new Date().toLocaleDateString('en-IN')}\n\n`;

    for (const project of projects) {
      const id = project.id;

      const expensesSumRes = await pool.query(
        'SELECT COALESCE(SUM(amount), 0) as total FROM expenses WHERE project_id = $1',
        [id]
      );
      const directExpenses = parseFloat(expensesSumRes.rows[0].total);
      const expensesListRes = await pool.query(
        'SELECT expense_date, category, description, amount FROM expenses WHERE project_id = $1 ORDER BY expense_date DESC, id DESC',
        [id]
      );

      const materialsSumRes = await pool.query(
        "SELECT COALESCE(SUM(cost), 0) as total FROM material_logs WHERE project_id = $1 AND log_type = 'consumption'",
        [id]
      );
      const materialCosts = parseFloat(materialsSumRes.rows[0].total);
      const materialsListRes = await pool.query(
        `SELECT m.name as material_name, m.unit, SUM(ml.quantity) as total_quantity, SUM(ml.cost) as total_cost
         FROM material_logs ml JOIN materials m ON ml.material_id = m.id
         WHERE ml.project_id = $1 AND ml.log_type = 'consumption'
         GROUP BY m.id, m.name, m.unit ORDER BY m.name ASC`,
        [id]
      );

      const laborSumRes = await pool.query(
        `SELECT COALESCE(SUM(
          CASE 
            WHEN a.status = 'present' AND w.wage_type = 'daily_wage' THEN w.wage_rate
            WHEN a.status = 'half_day' AND w.wage_type = 'daily_wage' THEN w.wage_rate * 0.5
            WHEN a.status = 'present' AND w.wage_type = 'monthly_salaried' THEN w.wage_rate / 30.0
            WHEN a.status = 'half_day' AND w.wage_type = 'monthly_salaried' THEN (w.wage_rate / 30.0) * 0.5
            ELSE 0 
          END
        ), 0) as total
        FROM attendance a JOIN workers w ON a.worker_id = w.id WHERE a.project_id = $1`,
        [id]
      );
      const laborCosts = parseFloat(laborSumRes.rows[0].total);
      const laborListRes = await pool.query(
        `SELECT w.full_name, w.wage_type, w.wage_rate, 
                COUNT(CASE WHEN a.status = 'present' THEN 1 END) as present_days,
                COUNT(CASE WHEN a.status = 'half_day' THEN 1 END) as half_days,
                COUNT(CASE WHEN a.status = 'absent' THEN 1 END) as absent_days,
                SUM(CASE 
                  WHEN a.status = 'present' AND w.wage_type = 'daily_wage' THEN w.wage_rate
                  WHEN a.status = 'half_day' AND w.wage_type = 'daily_wage' THEN w.wage_rate * 0.5
                  WHEN a.status = 'present' AND w.wage_type = 'monthly_salaried' THEN w.wage_rate / 30.0
                  WHEN a.status = 'half_day' AND w.wage_type = 'monthly_salaried' THEN (w.wage_rate / 30.0) * 0.5
                  ELSE 0 
                END) as worker_total_cost
         FROM attendance a JOIN workers w ON a.worker_id = w.id 
         WHERE a.project_id = $1 GROUP BY w.id, w.full_name, w.wage_type, w.wage_rate ORDER BY w.full_name`,
        [id]
      );

      const billedSumRes = await pool.query(
        'SELECT COALESCE(SUM(gross_amount), 0) as total FROM bills WHERE project_id = $1',
        [id]
      );
      const totalBilled = parseFloat(billedSumRes.rows[0].total);
      const receivedSumRes = await pool.query(
        "SELECT COALESCE(SUM(net_amount_received), 0) as total FROM bills WHERE project_id = $1 AND status = 'paid'",
        [id]
      );
      const totalReceived = parseFloat(receivedSumRes.rows[0].total);
      const billsListRes = await pool.query(
        'SELECT bill_number, gross_amount, net_amount_received, status, submitted_date, payment_date, transaction_ref FROM bills WHERE project_id = $1 ORDER BY submitted_date DESC, id DESC',
        [id]
      );

      const totalCost = directExpenses + materialCosts + laborCosts;
      const netProfit = parseFloat(project.contract_value) - totalCost;
      const profitMargin = parseFloat(project.contract_value) > 0 ? (netProfit / parseFloat(project.contract_value)) * 100 : 0;

      csv += `================================================================================\n`;
      csv += `PROJECT: "${project.name.replace(/"/g, '""')}" (ID: #${project.id})\n`;
      csv += `================================================================================\n`;
      csv += `Description,"${(project.description || '').replace(/"/g, '""')}"\n`;
      csv += `Status,${project.status}\n`;
      csv += `Start Date,${project.start_date ? new Date(project.start_date).toLocaleDateString('en-IN') : '--'}\n`;
      csv += `End Date,${project.end_date ? new Date(project.end_date).toLocaleDateString('en-IN') : '--'}\n`;
      csv += `Contract Value (INR),${project.contract_value}\n`;
      csv += `Total Expenditure (INR),${totalCost}\n`;
      csv += `Net Profit/Loss Balance (INR),${netProfit}\n`;
      csv += `Estimated Profit Margin,${profitMargin.toFixed(2)}%\n`;
      csv += `Total Billed (INR),${totalBilled}\n`;
      csv += `Total Received (INR),${totalReceived}\n\n`;

      csv += `--- LABOR EXPENDITURE ---\n`;
      csv += `Worker Name,Wage Profile,Present Days,Half Days,Absent Days,Total Wages Earned (INR)\n`;
      laborListRes.rows.forEach(r => {
        const rateLabel = r.wage_type === 'monthly_salaried' ? `${r.wage_rate}/mo` : `${r.wage_rate}/day`;
        csv += `"${r.full_name.replace(/"/g, '""')}","${r.wage_type.replace('_', ' ')} (${rateLabel})",${r.present_days},${r.half_days},${r.absent_days},${r.worker_total_cost}\n`;
      });
      csv += `Labor Subtotal,,,,,${laborCosts}\n\n`;

      csv += `--- MATERIAL STOCK CONSUMPTION ---\n`;
      csv += `Material Name,Quantity Consumed,Unit,Total Consumption Cost (INR)\n`;
      materialsListRes.rows.forEach(r => {
        csv += `"${r.material_name.replace(/"/g, '""')}",${r.total_quantity},"${r.unit}",${r.total_cost}\n`;
      });
      csv += `Material Subtotal,,,${materialCosts}\n\n`;

      csv += `--- DIRECT OPERATIONAL EXPENSES ---\n`;
      csv += `Expense Date,Category,Description,Amount (INR)\n`;
      expensesListRes.rows.forEach(r => {
        const dateStr = r.expense_date ? new Date(r.expense_date).toLocaleDateString('en-IN') : '--';
        csv += `"${dateStr}","${r.category}","${(r.description || '').replace(/"/g, '""')}",${r.amount}\n`;
      });
      csv += `Direct Expenses Subtotal,,,${directExpenses}\n\n`;

      csv += `--- GOVERNMENT BILLING & PAYMENTS ---\n`;
      csv += `Bill Number,Gross Amount (INR),Net Received (INR),Status,Submitted Date,Payment Date,Transaction Ref\n`;
      billsListRes.rows.forEach(r => {
        const subDate = r.submitted_date ? new Date(r.submitted_date).toLocaleDateString('en-IN') : '--';
        const payDate = r.payment_date ? new Date(r.payment_date).toLocaleDateString('en-IN') : '--';
        csv += `"${r.bill_number.replace(/"/g, '""')}",${r.gross_amount},${r.net_amount_received},"${r.status}","${subDate}","${payDate}","${(r.transaction_ref || '').replace(/"/g, '""')}"\n`;
      });
      csv += `Billing Totals,${totalBilled},${totalReceived}\n\n\n`;
    }

    res.send(csv);
  } catch (error) {
    console.error('Error generating consolidated projects CSV report:', error.message);
    res.status(500).send('Internal server error exporting consolidated projects CSV report.');
  }
});

module.exports = router;
