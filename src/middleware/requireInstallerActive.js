'use strict';

const { syncInstallerStatus } = require('../payments/trialLockService');

// ─────────────────────────────────────────────────────────────────────────────
// requireInstallerActive middleware
// Blocks write operations (POST, PUT, PATCH, DELETE) if the installer's
// account status is 'locked'.
//
// Read-only methods (GET, HEAD, OPTIONS) always pass through regardless of
// lock status — installers can still view their data after locking.
//
// Must run AFTER authenticate (req.user required).
// Only applies to role === 'installer'. Other roles pass through unchanged.
// ─────────────────────────────────────────────────────────────────────────────
function requireInstallerActive(req, res, next) {
  // Only enforce for installers
  if (!req.user || req.user.role !== 'installer') {
    return next();
  }

  // Read-only methods always pass through
  const readMethods = new Set(['GET', 'HEAD', 'OPTIONS']);
  if (readMethods.has(req.method.toUpperCase())) {
    return next();
  }

  // Sync status from DB (ensures cron-expired accounts are caught in real-time)
  let statusObj;
  try {
    statusObj = syncInstallerStatus(req.user.id);
  } catch (err) {
    return res.status(500).json({ error: 'Could not verify account status.' });
  }

  if (statusObj.status === 'locked') {
    return res.status(403).json({
      error:   'Account locked.',
      message: statusObj.message,
      status:  'locked',
    });
  }

  next();
}

module.exports = requireInstallerActive;
