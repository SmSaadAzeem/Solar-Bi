'use strict';

require('dotenv').config();
const { db }              = require('../db/database');
const crypto              = require('crypto');

// ─────────────────────────────────────────────────────────────────────────────
// TRIAL LOCK SERVICE
// The ONLY module allowed to read/write installer payment & status fields.
// Completely decoupled from auth — auth reads status, this writes it.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Calculate the number of whole days between two Date objects.
 * @param {Date} from
 * @param {Date} to
 * @returns {number}
 */
function daysBetween(from, to) {
  const ms = to.getTime() - from.getTime();
  return Math.max(0, Math.ceil(ms / (1000 * 60 * 60 * 24)));
}

// ─────────────────────────────────────────────────────────────────────────────
// computeInstallerStatus  — pure function, no DB access
// ─────────────────────────────────────────────────────────────────────────────
/**
 * Compute the effective status for an installer record.
 * Priority: paidUntil > trialEndsAt > locked
 *
 * @param {object} installer  — row from installers table
 * @returns {{ status: string, daysRemaining: number|null, message: string }}
 */
function computeInstallerStatus(installer) {
  const now      = new Date();
  const paidUntil  = installer.paidUntil  ? new Date(installer.paidUntil)  : null;
  const trialEnds  = installer.trialEndsAt ? new Date(installer.trialEndsAt) : null;

  // ── 1. Paid subscription active ─────────────────────────────────────────
  if (paidUntil && paidUntil > now) {
    const days = daysBetween(now, paidUntil);
    return {
      status:       'active',
      daysRemaining: days,
      message:      `Active — paid until ${paidUntil.toISOString().slice(0, 10)} (${days} day(s) remaining)`,
    };
  }

  // ── 2. Trial still running ───────────────────────────────────────────────
  if (trialEnds && trialEnds > now) {
    const days = daysBetween(now, trialEnds);
    return {
      status:       'trial',
      daysRemaining: days,
      message:      `Trial — ${days} day(s) remaining (expires ${trialEnds.toISOString().slice(0, 10)})`,
    };
  }

  // ── 3. Locked ────────────────────────────────────────────────────────────
  return {
    status:       'locked',
    daysRemaining: null,
    message:      'Account locked — trial is expired and no active subscription. Contact your administrator.',
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// syncInstallerStatus
// ─────────────────────────────────────────────────────────────────────────────
/**
 * Fetch an installer from DB, compute their effective status, update the DB
 * status column if it has changed, and return the computed status object.
 *
 * @param {string} installerId
 * @returns {{ status: string, daysRemaining: number|null, message: string }}
 */
function syncInstallerStatus(installerId) {
  const installer = db.prepare(
    'SELECT * FROM installers WHERE id = ?'
  ).get(installerId);

  if (!installer) throw new Error(`Installer ${installerId} not found`);

  const computed = computeInstallerStatus(installer);

  // Update DB if status column has drifted (e.g., trial expired overnight)
  if (installer.status !== computed.status) {
    db.prepare(
      'UPDATE installers SET status = ? WHERE id = ?'
    ).run(computed.status, installerId);
  }

  return computed;
}

// ─────────────────────────────────────────────────────────────────────────────
// recordPaymentAndUnlock
// ─────────────────────────────────────────────────────────────────────────────
/**
 * Log a manual payment and extend the installer's paidUntil date.
 *
 * @param {string} installerId
 * @param {object} paymentData
 * @param {number} paymentData.amount
 * @param {string} paymentData.method
 * @param {string} paymentData.paidAt       — ISO datetime string
 * @param {string} paymentData.periodStart  — ISO datetime string
 * @param {string} paymentData.periodEnd    — ISO datetime string
 * @param {string} [paymentData.notes]
 * @param {string} adminId                  — admin recording the payment
 * @returns {object} saved payment row
 */
function recordPaymentAndUnlock(installerId, paymentData, adminId) {
  const { amount, method, paidAt, periodStart, periodEnd, notes } = paymentData;

  if (!amount || !method || !paidAt || !periodStart || !periodEnd) {
    throw new Error('Missing required payment fields: amount, method, paidAt, periodStart, periodEnd');
  }

  const paymentId = crypto.randomUUID();

  // Insert payment record
  db.prepare(`
    INSERT INTO payments (id, installerId, amount, method, paidAt, periodStart, periodEnd, notes, recordedBy)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(paymentId, installerId, amount, method, paidAt, periodStart, periodEnd, notes || null, adminId);

  // Extend paidUntil to MAX(current paidUntil, periodEnd)
  db.prepare(`
    UPDATE installers
    SET paidUntil = CASE
      WHEN paidUntil IS NULL THEN ?
      WHEN paidUntil < ?     THEN ?
      ELSE paidUntil
    END
    WHERE id = ?
  `).run(periodEnd, periodEnd, periodEnd, installerId);

  // Sync status (will set status = 'active' since paidUntil is now in the future)
  syncInstallerStatus(installerId);

  // Return saved payment
  return db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
}

// ─────────────────────────────────────────────────────────────────────────────
// dailyLockSweep
// ─────────────────────────────────────────────────────────────────────────────
/**
 * Iterate over all installers and sync their status.
 * Designed to be called by a daily cron job.
 * Logs summary to console.
 */
function dailyLockSweep() {
  const installers = db.prepare('SELECT id, name, status FROM installers').all();
  console.log(`[dailyLockSweep] Checking ${installers.length} installer(s)...`);

  const results = { active: 0, trial: 0, locked: 0, errors: 0 };

  for (const inst of installers) {
    try {
      const { status } = syncInstallerStatus(inst.id);
      results[status] = (results[status] || 0) + 1;
      if (status === 'locked' && inst.status !== 'locked') {
        console.log(`[dailyLockSweep] 🔒 Locked: ${inst.name} (${inst.id})`);
      }
    } catch (err) {
      console.error(`[dailyLockSweep] Error processing ${inst.id}:`, err.message);
      results.errors++;
    }
  }

  console.log(
    `[dailyLockSweep] Done — active: ${results.active}, trial: ${results.trial}, locked: ${results.locked}, errors: ${results.errors}`
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// getInstallerStatusSummary
// ─────────────────────────────────────────────────────────────────────────────
/**
 * Returns the full computed status object for an installer.
 * Used to populate the dashboard status banner.
 *
 * @param {string} installerId
 * @returns {{ status: string, daysRemaining: number|null, message: string }}
 */
function getInstallerStatusSummary(installerId) {
  return syncInstallerStatus(installerId);
}

module.exports = {
  computeInstallerStatus,
  syncInstallerStatus,
  recordPaymentAndUnlock,
  dailyLockSweep,
  getInstallerStatusSummary,
};
