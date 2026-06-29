'use strict';

const express = require('express');
const bcrypt  = require('bcryptjs');
const crypto  = require('crypto');
require('dotenv').config();

const { db }             = require('../db/database');
const authenticate       = require('../middleware/authenticate');
const requireRole        = require('../middleware/requireRole');
const formatRegistry     = require('../mapper/formatRegistry');
const { recordPaymentAndUnlock, dailyLockSweep, getInstallerStatusSummary } = require('../payments/trialLockService');

const router = express.Router();

// ── Global middleware — admin only ────────────────────────────────────────────
router.use(authenticate);
router.use(requireRole('admin'));

// ─────────────────────────────────────────────────────────────────────────────
// OVERVIEW
// GET /admin/overview
// ─────────────────────────────────────────────────────────────────────────────
router.get('/overview', (req, res) => {
  try {
    const installerCount = db.prepare('SELECT COUNT(*) AS c FROM installers').get().c;
    const customerCount  = db.prepare('SELECT COUNT(*) AS c FROM customers').get().c;
    const plantCount     = db.prepare('SELECT COUNT(*) AS c FROM plants').get().c;
    const readingCount   = db.prepare('SELECT COUNT(*) AS c FROM dailyReadings').get().c;
    const lockedCount    = db.prepare("SELECT COUNT(*) AS c FROM installers WHERE status='locked'").get().c;
    const activeCount    = db.prepare("SELECT COUNT(*) AS c FROM installers WHERE status='active'").get().c;
    const trialCount     = db.prepare("SELECT COUNT(*) AS c FROM installers WHERE status='trial'").get().c;
    return res.json({
      installers: { total: installerCount, active: activeCount, trial: trialCount, locked: lockedCount },
      customers:  customerCount,
      plants:     plantCount,
      readings:   readingCount,
    });
  } catch (err) {
    console.error('[admin/overview]', err);
    return res.status(500).json({ error: 'Failed to fetch overview.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// INSTALLERS
// ─────────────────────────────────────────────────────────────────────────────

// GET /admin/installers
router.get('/installers', (req, res) => {
  try {
    const rows = db.prepare(
      'SELECT id, name, email, status, trialEndsAt, paidUntil, createdAt FROM installers ORDER BY createdAt DESC'
    ).all();
    return res.json({ installers: rows });
  } catch (err) {
    console.error('[admin/installers GET]', err);
    return res.status(500).json({ error: 'Failed to fetch installers.' });
  }
});

// POST /admin/installers — create a new installer account
router.post('/installers', (req, res) => {
  try {
    const { name, email, password, trialDays } = req.body;
    if (!name || !email || !password) {
      return res.status(400).json({ error: 'name, email, and password are required.' });
    }
    const existing = db.prepare('SELECT id FROM installers WHERE email = ?').get(email);
    if (existing) return res.status(409).json({ error: 'Installer with that email already exists.' });

    const rounds       = parseInt(process.env.BCRYPT_ROUNDS || '12', 10);
    const passwordHash = bcrypt.hashSync(password, rounds);
    const id           = crypto.randomUUID();
    const days         = parseInt(trialDays || process.env.TRIAL_DAYS || '10', 10);
    const trialEndsAt  = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();

    db.prepare(`
      INSERT INTO installers (id, name, email, passwordHash, trialEndsAt, status)
      VALUES (?, ?, ?, ?, ?, 'trial')
    `).run(id, name, email, passwordHash, trialEndsAt);

    return res.status(201).json({
      installer: { id, name, email, status: 'trial', trialEndsAt },
    });
  } catch (err) {
    console.error('[admin/installers POST]', err);
    return res.status(500).json({ error: 'Failed to create installer.' });
  }
});

// GET /admin/installers/:installerId
router.get('/installers/:installerId', (req, res) => {
  try {
    const installer = db.prepare(
      'SELECT id, name, email, status, trialEndsAt, paidUntil, createdAt FROM installers WHERE id = ?'
    ).get(req.params.installerId);
    if (!installer) return res.status(404).json({ error: 'Installer not found.' });

    const statusDetail = getInstallerStatusSummary(req.params.installerId);
    return res.json({ installer: { ...installer, ...statusDetail } });
  } catch (err) {
    console.error('[admin/installers/:id GET]', err);
    return res.status(500).json({ error: 'Failed to fetch installer.' });
  }
});

// DELETE /admin/installers/:installerId
router.delete('/installers/:installerId', (req, res) => {
  try {
    const installer = db.prepare('SELECT id FROM installers WHERE id = ?').get(req.params.installerId);
    if (!installer) return res.status(404).json({ error: 'Installer not found.' });

    db.prepare('DELETE FROM installers WHERE id = ?').run(req.params.installerId);
    return res.json({ message: 'Installer deleted.' });
  } catch (err) {
    console.error('[admin/installers/:id DELETE]', err);
    return res.status(500).json({ error: 'Failed to delete installer.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// PAYMENTS
// ─────────────────────────────────────────────────────────────────────────────

// POST /admin/installers/:installerId/payments
router.post('/installers/:installerId/payments', (req, res) => {
  try {
    const installer = db.prepare('SELECT id FROM installers WHERE id = ?').get(req.params.installerId);
    if (!installer) return res.status(404).json({ error: 'Installer not found.' });

    const payment = recordPaymentAndUnlock(
      req.params.installerId,
      req.body,
      req.user.id,
    );
    return res.status(201).json({ payment });
  } catch (err) {
    console.error('[admin/payments POST]', err);
    return res.status(400).json({ error: err.message || 'Failed to record payment.' });
  }
});

// GET /admin/installers/:installerId/payments
router.get('/installers/:installerId/payments', (req, res) => {
  try {
    const installer = db.prepare('SELECT id FROM installers WHERE id = ?').get(req.params.installerId);
    if (!installer) return res.status(404).json({ error: 'Installer not found.' });

    const payments = db.prepare(
      'SELECT * FROM payments WHERE installerId = ? ORDER BY paidAt DESC'
    ).all(req.params.installerId);
    return res.json({ payments });
  } catch (err) {
    console.error('[admin/payments GET]', err);
    return res.status(500).json({ error: 'Failed to fetch payments.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// LOCK SWEEP  (manual trigger)
// POST /admin/lock-sweep
// ─────────────────────────────────────────────────────────────────────────────
router.post('/lock-sweep', (req, res) => {
  try {
    dailyLockSweep();
    return res.json({ message: 'Lock sweep completed. Check server logs for details.' });
  } catch (err) {
    console.error('[admin/lock-sweep]', err);
    return res.status(500).json({ error: 'Lock sweep failed.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// FORMAT MAPPINGS  (self-learning mapper admin tools)
// ─────────────────────────────────────────────────────────────────────────────

// GET /admin/mappings
router.get('/mappings', (req, res) => {
  try {
    const mappings = formatRegistry.getAllMappings();
    return res.json({ mappings });
  } catch (err) {
    console.error('[admin/mappings GET]', err);
    return res.status(500).json({ error: 'Failed to fetch mappings.' });
  }
});

// POST /admin/mappings/:mappingId/promote
router.post('/mappings/:mappingId/promote', (req, res) => {
  try {
    formatRegistry.promoteToGlobal(req.params.mappingId);
    return res.json({ message: 'Mapping promoted to global.' });
  } catch (err) {
    console.error('[admin/mappings/promote]', err);
    return res.status(400).json({ error: err.message || 'Failed to promote mapping.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// PLANTS (all plants, cross-installer visibility for admin)
// ─────────────────────────────────────────────────────────────────────────────

// GET /admin/plants
router.get('/plants', (req, res) => {
  try {
    const plants = db.prepare(`
      SELECT p.*, i.name AS installerName, i.email AS installerEmail
      FROM plants p
      LEFT JOIN installers i ON i.id = p.installerId
      ORDER BY p.createdAt DESC
    `).all();
    return res.json({ plants });
  } catch (err) {
    console.error('[admin/plants GET]', err);
    return res.status(500).json({ error: 'Failed to fetch plants.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// READINGS (cross-installer)
// ─────────────────────────────────────────────────────────────────────────────

// GET /admin/plants/:plantId/readings
router.get('/plants/:plantId/readings', (req, res) => {
  try {
    const { from, to, limit = 90 } = req.query;
    let sql    = 'SELECT * FROM dailyReadings WHERE plantId = ?';
    const args = [req.params.plantId];
    if (from) { sql += ' AND readingDate >= ?'; args.push(from); }
    if (to)   { sql += ' AND readingDate <= ?'; args.push(to);   }
    sql += ' ORDER BY readingDate DESC LIMIT ?';
    args.push(Math.min(parseInt(limit, 10) || 90, 365));

    const rows = db.prepare(sql).all(...args).map(hydrateReading);
    return res.json({ readings: rows });
  } catch (err) {
    console.error('[admin/readings GET]', err);
    return res.status(500).json({ error: 'Failed to fetch readings.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────
function hydrateReading(row) {
  return {
    ...row,
    phaseVoltages: safeJson(row.phaseVoltages, []),
    phaseCurrents: safeJson(row.phaseCurrents, []),
  };
}

function safeJson(str, fallback) {
  if (!str) return fallback;
  try { return JSON.parse(str); } catch { return fallback; }
}

module.exports = router;
