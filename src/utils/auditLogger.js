const { pool } = require('../config/db');

/**
 * Unified audit logger — supports TWO call signatures:
 *
 * NEW (object-based, used by materials/expenses/billing/todo/backup routes):
 *   logAction({ userId, action, entity, entityId, oldData, newData, description })
 *
 * LEGACY (positional, used by projects/workers routes):
 *   logAction(pool, userId, action, tableName, recordId, oldValues, newValues)
 */
async function logAction(arg1, arg2, arg3, arg4, arg5, arg6, arg7) {
  let userId, action, tableName, recordId, oldValues, newValues, description;

  // Detect call style: if arg1 is an object with 'action' key → new style
  if (arg1 && typeof arg1 === 'object' && arg1.action !== undefined) {
    ({ userId, action, entity: tableName, entityId: recordId, oldData: oldValues, newData: newValues, description } = arg1);
  } else {
    // Legacy positional: (pool_ignored, userId, action, tableName, recordId, oldValues, newValues)
    // arg1 was the pool — ignore it, we use module-level pool
    userId    = arg2;
    action    = arg3;
    tableName = arg4;
    recordId  = arg5;
    oldValues = arg6;
    newValues = arg7;
  }

  try {
    const query = `
      INSERT INTO audit_logs (user_id, action, table_name, record_id, old_values, new_values, description)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING *
    `;
    const result = await pool.query(query, [
      userId    || null,
      action,
      tableName || null,
      recordId  || null,
      oldValues ? JSON.stringify(oldValues) : null,
      newValues ? JSON.stringify(newValues) : null,
      description || null
    ]);
    return result.rows[0];
  } catch (err) {
    console.error('[AuditLog] Failed to log action:', err.message);
    // Graceful degradation — never crash the calling transaction
    return null;
  }
}

module.exports = { logAction };
