'use strict';

const express = require('express');
const path    = require('path');
const fs      = require('fs');
require('dotenv').config();

const { db }           = require('../db/database');
const authenticate     = require('../middleware/authenticate');
const requireRole      = require('../middleware/requireRole');
const requireOwnership = require('../middleware/requireOwnership');

const REPORTS_DIR = path.resolve(process.env.REPORTS_DIR || './data/reports');

const router = express.Router();

// ── Global middleware ─────────────────────────────────────────────────────────
router.use(authenticate);
router.use(requireRole('customer'));
router.use(requireOwnership);

// ─────────────────────────────────────────────────────────────────────────────
// GET /customer/plants
// List all plants this customer has been granted access to.
// ─────────────────────────────────────────────────────────────────────────────
router.get('/plants', (req, res) => {
  try {
    const { clause, params } = req.scope.plantsWhere();
    const plants = db.prepare(
      `SELECT p.id, p.name, p.location, p.brand, p.capacityKwp, p.createdAt
       FROM plants p WHERE ${clause} ORDER BY p.name ASC`
    ).all(...params);
    return res.json({ plants });
  } catch (err) {
    console.error('[customer/plants GET]', err);
    return res.status(500).json({ error: 'Failed to fetch plants.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /customer/plants/:plantId
// ─────────────────────────────────────────────────────────────────────────────
router.get('/plants/:plantId', (req, res) => {
  try {
    if (!req.scope.canAccessPlant(req.params.plantId)) {
      return res.status(404).json({ error: 'Plant not found.' });
    }
    const plant = db.prepare(
      'SELECT id, name, location, brand, capacityKwp, createdAt FROM plants WHERE id = ?'
    ).get(req.params.plantId);
    if (!plant) return res.status(404).json({ error: 'Plant not found.' });
    return res.json({ plant });
  } catch (err) {
    console.error('[customer/plants/:id GET]', err);
    return res.status(500).json({ error: 'Failed to fetch plant.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /customer/plants/:plantId/readings
// Query params: from (YYYY-MM-DD), to, limit (default 90, max 365)
// ─────────────────────────────────────────────────────────────────────────────
router.get('/plants/:plantId/readings', (req, res) => {
  try {
    if (!req.scope.canAccessPlant(req.params.plantId)) {
      return res.status(404).json({ error: 'Plant not found.' });
    }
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
    console.error('[customer/readings GET]', err);
    return res.status(500).json({ error: 'Failed to fetch readings.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /customer/plants/:plantId/reports
// List report metadata for a plant the customer can access.
// ─────────────────────────────────────────────────────────────────────────────
router.get('/plants/:plantId/reports', (req, res) => {
  try {
    if (!req.scope.canAccessPlant(req.params.plantId)) {
      return res.status(404).json({ error: 'Plant not found.' });
    }
    const reports = db.prepare(`
      SELECT id, plantId, reportDate, pdfPath, generatedAt
      FROM reportHistory
      WHERE plantId = ?
      ORDER BY reportDate DESC
    `).all(req.params.plantId);
    return res.json({ reports });
  } catch (err) {
    console.error('[customer/reports list GET]', err);
    return res.status(500).json({ error: 'Failed to fetch reports.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /customer/reports/:reportId
// View HTML report — verify plant ownership before returning content.
// ─────────────────────────────────────────────────────────────────────────────
router.get('/reports/:reportId', (req, res) => {
  try {
    const report = db.prepare('SELECT * FROM reportHistory WHERE id = ?').get(req.params.reportId);
    // Return 404 for both missing and unauthorised (prevent info leakage)
    if (!report) return res.status(404).json({ error: 'Report not found.' });
    if (!req.scope.canAccessPlant(report.plantId)) {
      return res.status(404).json({ error: 'Report not found.' });
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(report.htmlContent);
  } catch (err) {
    console.error('[customer/reports/:id GET]', err);
    return res.status(500).json({ error: 'Failed to retrieve report.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /customer/reports/:reportId/pdf
// Download PDF if it exists; 404 otherwise.
// ─────────────────────────────────────────────────────────────────────────────
router.get('/reports/:reportId/pdf', (req, res) => {
  try {
    const report = db.prepare('SELECT * FROM reportHistory WHERE id = ?').get(req.params.reportId);
    if (!report) return res.status(404).json({ error: 'Report not found.' });
    if (!req.scope.canAccessPlant(report.plantId)) {
      return res.status(404).json({ error: 'Report not found.' });
    }
    if (!report.pdfPath) {
      return res.status(404).json({ error: 'PDF has not been generated for this report yet.' });
    }
    const fullPath = path.join(REPORTS_DIR, report.pdfPath);
    if (!fs.existsSync(fullPath)) {
      return res.status(404).json({ error: 'PDF file not found on server.' });
    }
    return res.download(fullPath, report.pdfPath, (err) => {
      if (err) console.error('[customer pdf download]', err);
    });
  } catch (err) {
    console.error('[customer/reports/:id/pdf GET]', err);
    return res.status(500).json({ error: 'Failed to retrieve PDF.' });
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
