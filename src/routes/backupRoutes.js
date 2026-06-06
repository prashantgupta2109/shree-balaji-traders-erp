const express = require('express');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { authenticateToken, authorizeRoles } = require('../middleware/auth');
const { logAction } = require('../utils/auditLogger');

const router = express.Router();

// ──────────────────────────────────────────────
// Paths & constants
// ──────────────────────────────────────────────
const PROJECT_ROOT = path.join(__dirname, '../../');
const PG_DUMP     = path.join(PROJECT_ROOT, '.tools/pgsql/bin/pg_dump.exe');
const BACKUP_DIR  = path.join(PROJECT_ROOT, 'backups');
const MAX_BACKUPS = 30; // rolling retention – keep latest 30

// Ensure backup folder exists
if (!fs.existsSync(BACKUP_DIR)) {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
}

// ──────────────────────────────────────────────
// Helper: run pg_dump and write to file
// ──────────────────────────────────────────────
function runPgDump(filePath) {
  return new Promise((resolve, reject) => {
    const env = {
      ...process.env,
      PGPASSWORD: process.env.DB_PASSWORD || ''
    };

    const args = [
      '-h', process.env.DB_HOST     || '127.0.0.1',
      '-p', process.env.DB_PORT     || '5432',
      '-U', process.env.DB_USER     || 'postgres',
      '-d', process.env.DB_DATABASE || 'balajis_erp',
      '--no-password',
      '--format=plain',   // plain SQL – human-readable, easiest to restore
      '--no-owner',
      '--no-acl',
      '--file', filePath
    ];

    const proc = spawn(PG_DUMP, args, { env });

    let stderr = '';
    proc.stderr.on('data', d => { stderr += d.toString(); });

    proc.on('close', code => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`pg_dump exited with code ${code}: ${stderr}`));
      }
    });

    proc.on('error', err => reject(new Error(`Failed to start pg_dump: ${err.message}`)));
  });
}

// ──────────────────────────────────────────────
// Helper: prune old backups (keep newest N)
// ──────────────────────────────────────────────
function pruneOldBackups() {
  try {
    const files = fs.readdirSync(BACKUP_DIR)
      .filter(f => f.endsWith('.sql'))
      .map(f => ({
        name: f,
        mtime: fs.statSync(path.join(BACKUP_DIR, f)).mtime
      }))
      .sort((a, b) => b.mtime - a.mtime); // newest first

    if (files.length > MAX_BACKUPS) {
      const toDelete = files.slice(MAX_BACKUPS);
      toDelete.forEach(f => {
        fs.unlinkSync(path.join(BACKUP_DIR, f.name));
        console.log(`[Backup] Pruned old backup: ${f.name}`);
      });
    }
  } catch (err) {
    console.error('[Backup] Pruning error:', err.message);
  }
}

// ──────────────────────────────────────────────
// GET /api/backup/list  – list all backup files
// Protected: Admin only
// ──────────────────────────────────────────────
router.get('/list', authenticateToken, authorizeRoles('admin'), (req, res) => {
  try {
    if (!fs.existsSync(BACKUP_DIR)) {
      return res.json([]);
    }

    const files = fs.readdirSync(BACKUP_DIR)
      .filter(f => f.endsWith('.sql'))
      .map(f => {
        const stat = fs.statSync(path.join(BACKUP_DIR, f));
        return {
          filename: f,
          sizeBytes: stat.size,
          createdAt: stat.mtime
        };
      })
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    res.json(files);
  } catch (err) {
    console.error('[Backup] Error listing backups:', err.message);
    res.status(500).json({ error: 'Failed to list backup files.' });
  }
});

// ──────────────────────────────────────────────
// POST /api/backup/create  – trigger manual backup
// Protected: Admin only
// ──────────────────────────────────────────────
router.post('/create', authenticateToken, authorizeRoles('admin'), async (req, res) => {
  const { label } = req.body; // optional custom label
  const userId = req.user.id;

  const ts       = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const safeLbl  = label ? `_${label.replace(/[^a-z0-9_-]/gi, '_').slice(0, 30)}` : '';
  const filename = `backup_${ts}${safeLbl}.sql`;
  const filePath = path.join(BACKUP_DIR, filename);

  try {
    await runPgDump(filePath);
    pruneOldBackups();

    const stat = fs.statSync(filePath);

    await logAction({
      userId,
      action: 'BACKUP_CREATED',
      entity: 'system',
      entityId: null,
      newData: { filename, sizeBytes: stat.size, label: label || null },
      description: `Manual database backup created: ${filename}`
    });

    res.status(201).json({
      message: 'Backup created successfully.',
      filename,
      sizeBytes: stat.size,
      createdAt: stat.mtime
    });
  } catch (err) {
    console.error('[Backup] pg_dump error:', err.message);
    // Clean up partial file if it exists
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    res.status(500).json({ error: `Backup failed: ${err.message}` });
  }
});

// ──────────────────────────────────────────────
// GET /api/backup/download/:filename  – download a backup
// Protected: Admin only
// ──────────────────────────────────────────────
router.get('/download/:filename', authenticateToken, authorizeRoles('admin'), (req, res) => {
  const { filename } = req.params;

  // Sanitise – prevent path traversal
  const safe = path.basename(filename);
  if (!safe.endsWith('.sql') || safe !== filename) {
    return res.status(400).json({ error: 'Invalid filename.' });
  }

  const filePath = path.join(BACKUP_DIR, safe);
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'Backup file not found.' });
  }

  res.download(filePath, safe, err => {
    if (err) {
      console.error('[Backup] Download error:', err.message);
    }
  });
});

// ──────────────────────────────────────────────
// DELETE /api/backup/:filename  – delete a backup
// Protected: Admin only
// ──────────────────────────────────────────────
router.delete('/:filename', authenticateToken, authorizeRoles('admin'), async (req, res) => {
  const { filename } = req.params;
  const safe = path.basename(filename);

  if (!safe.endsWith('.sql') || safe !== filename) {
    return res.status(400).json({ error: 'Invalid filename.' });
  }

  const filePath = path.join(BACKUP_DIR, safe);
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'Backup file not found.' });
  }

  try {
    fs.unlinkSync(filePath);

    await logAction({
      userId: req.user.id,
      action: 'BACKUP_DELETED',
      entity: 'system',
      entityId: null,
      oldData: { filename: safe },
      description: `Backup file deleted: ${safe}`
    });

    res.json({ message: `Backup "${safe}" deleted.` });
  } catch (err) {
    console.error('[Backup] Delete error:', err.message);
    res.status(500).json({ error: 'Failed to delete backup.' });
  }
});

// ──────────────────────────────────────────────
// GET /api/backup/status  – pg_dump availability check
// ──────────────────────────────────────────────
router.get('/status', authenticateToken, authorizeRoles('admin'), (req, res) => {
  const pgDumpExists = fs.existsSync(PG_DUMP);
  const backupDirExists = fs.existsSync(BACKUP_DIR);

  let totalBackups = 0;
  let latestBackup = null;
  let totalSizeBytes = 0;

  if (backupDirExists) {
    const files = fs.readdirSync(BACKUP_DIR)
      .filter(f => f.endsWith('.sql'))
      .map(f => {
        const stat = fs.statSync(path.join(BACKUP_DIR, f));
        return { name: f, mtime: stat.mtime, size: stat.size };
      })
      .sort((a, b) => b.mtime - a.mtime);

    totalBackups = files.length;
    latestBackup = files[0] ? { filename: files[0].name, createdAt: files[0].mtime } : null;
    totalSizeBytes = files.reduce((acc, f) => acc + f.size, 0);
  }

  res.json({
    pgDumpAvailable: pgDumpExists,
    backupDirectory: BACKUP_DIR,
    totalBackups,
    latestBackup,
    totalSizeBytes,
    maxBackupsRetained: MAX_BACKUPS
  });
});

module.exports = router;
