'use strict';

const express  = require('express');
const multer   = require('multer');
const crypto   = require('crypto');
const path     = require('path');
const fs       = require('fs');
const bcrypt   = require('bcryptjs');
require('dotenv').config();

const { db }                    = require('../db/database');
const authenticate              = require('../middleware/authenticate');
const requireRole               = require('../middleware/requireRole');
const requireOwnership          = require('../middleware/requireOwnership');
const requireInstallerActive    = require('../middleware/requireInstallerActive');
const { parseAndMap, applyMapping } = require('../mapper/columnMapper');
const formatRegistry            = require('../mapper/formatRegistry');
const { generateReport }        = require('../reports/reportEngine');
const { generatePdf }           = require('../reports/pdfGenerator');
const { getInstallerStatusSummary } = require('../payments/trialLockService');

const UPLOADS_DIR = path.resolve(process.env.UPLOADS_DIR || './data/uploads');
const REPORTS_DIR = path.resolve(process.env.REPORTS_DIR || './data/reports');

const router = express.Router();

// ── Global middleware for all installer routes ────────────────────────────────
router.use(authenticate);
router.use(requireRole('installer'));
router.use(requireOwnership);
router.use(requireInstallerActive);

// ── Multer — memory storage, 10 MB limit, CSV only ───────────────────────────
const upload = multer({
  storage: multer.memoryStorage(),
  limits:  { fileSize: 10 * 1024 * 1024 },
  fileFilter(_req, file, cb) {
    if (
      file.mimetype === 'text/csv' ||
      file.mimetype === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
      file.mimetype === 'application/vnd.ms-excel' ||
      file.originalname.toLowerCase().endsWith('.csv') ||
      file.originalname.toLowerCase().endsWith('.xlsx') ||
      file.originalname.toLowerCase().endsWith('.xls')
    ) {
      cb(null, true);
    } else {
      cb(new Error('Only .csv, .xlsx, or .xls files are allowed.'));
    }
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /installer/status
// ─────────────────────────────────────────────────────────────────────────────
router.get('/status', (req, res) => {
  try {
    const summary = getInstallerStatusSummary(req.user.id);
    return res.json(summary);
  } catch (err) {
    console.error('[installer/status]', err);
    return res.status(500).json({ error: 'Failed to fetch status.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// PLANTS
// ─────────────────────────────────────────────────────────────────────────────

// GET /installer/plants
router.get('/plants', (req, res) => {
  try {
    const { clause, params } = req.scope.plantsWhere();
    const plants = db.prepare(`SELECT * FROM plants WHERE ${clause} ORDER BY createdAt DESC`).all(...params);
    return res.json({ plants });
  } catch (err) {
    console.error('[installer/plants GET]', err);
    return res.status(500).json({ error: 'Failed to fetch plants.' });
  }
});

// POST /installer/plants
router.post('/plants', (req, res) => {
  try {
    const { name, location, brand, capacityKwp, peakSunHours } = req.body;
    if (!name) return res.status(400).json({ error: 'Plant name is required.' });

    const id = crypto.randomUUID();
    db.prepare(`
      INSERT INTO plants (id, installerId, name, location, brand, capacityKwp, peakSunHours)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, req.user.id, name, location || null, brand || null,
           capacityKwp ? parseFloat(capacityKwp) : null,
           peakSunHours ? parseFloat(peakSunHours) : null);

    const plant = db.prepare('SELECT * FROM plants WHERE id = ?').get(id);
    return res.status(201).json({ plant });
  } catch (err) {
    console.error('[installer/plants POST]', err);
    return res.status(500).json({ error: 'Failed to create plant.' });
  }
});

// GET /installer/plants/:plantId
router.get('/plants/:plantId', (req, res) => {
  try {
    if (!req.scope.canAccessPlant(req.params.plantId)) {
      return res.status(404).json({ error: 'Plant not found.' });
    }
    const plant = db.prepare('SELECT * FROM plants WHERE id = ?').get(req.params.plantId);
    if (!plant) return res.status(404).json({ error: 'Plant not found.' });
    return res.json({ plant });
  } catch (err) {
    console.error('[installer/plants/:id GET]', err);
    return res.status(500).json({ error: 'Failed to fetch plant.' });
  }
});

// PUT /installer/plants/:plantId
router.put('/plants/:plantId', (req, res) => {
  try {
    if (!req.scope.canAccessPlant(req.params.plantId)) {
      return res.status(404).json({ error: 'Plant not found.' });
    }
    const { name, location, brand, capacityKwp, peakSunHours } = req.body;
    db.prepare(`
      UPDATE plants
      SET name=COALESCE(?,name), location=COALESCE(?,location), brand=COALESCE(?,brand),
          capacityKwp=COALESCE(?,capacityKwp), peakSunHours=COALESCE(?,peakSunHours)
      WHERE id=?
    `).run(name || null, location || null, brand || null,
           capacityKwp ? parseFloat(capacityKwp) : null,
           peakSunHours ? parseFloat(peakSunHours) : null,
           req.params.plantId);
    const plant = db.prepare('SELECT * FROM plants WHERE id = ?').get(req.params.plantId);
    return res.json({ plant });
  } catch (err) {
    console.error('[installer/plants/:id PUT]', err);
    return res.status(500).json({ error: 'Failed to update plant.' });
  }
});

// DELETE /installer/plants/:plantId
router.delete('/plants/:plantId', (req, res) => {
  try {
    if (!req.scope.canAccessPlant(req.params.plantId)) {
      return res.status(404).json({ error: 'Plant not found.' });
    }
    db.prepare('DELETE FROM plants WHERE id = ?').run(req.params.plantId);
    return res.json({ message: 'Plant deleted.' });
  } catch (err) {
    console.error('[installer/plants/:id DELETE]', err);
    return res.status(500).json({ error: 'Failed to delete plant.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// CUSTOMERS
// ─────────────────────────────────────────────────────────────────────────────

// GET /installer/customers
router.get('/customers', (req, res) => {
  try {
    const customers = db.prepare(
      'SELECT id, name, email, createdAt FROM customers WHERE installerId = ? ORDER BY createdAt DESC'
    ).all(req.user.id);
    return res.json({ customers });
  } catch (err) {
    console.error('[installer/customers GET]', err);
    return res.status(500).json({ error: 'Failed to fetch customers.' });
  }
});

// POST /installer/customers
router.post('/customers', (req, res) => {
  try {
    const { name, email, password } = req.body;
    if (!name || !email || !password) {
      return res.status(400).json({ error: 'name, email, and password are required.' });
    }
    const existing = db.prepare('SELECT id FROM customers WHERE email = ?').get(email);
    if (existing) return res.status(409).json({ error: 'A customer with that email already exists.' });

    const rounds       = parseInt(process.env.BCRYPT_ROUNDS || '12', 10);
    const passwordHash = bcrypt.hashSync(password, rounds);
    const id           = crypto.randomUUID();

    db.prepare(`
      INSERT INTO customers (id, installerId, name, email, passwordHash)
      VALUES (?, ?, ?, ?, ?)
    `).run(id, req.user.id, name, email, passwordHash);

    return res.status(201).json({ customer: { id, name, email } });
  } catch (err) {
    console.error('[installer/customers POST]', err);
    return res.status(500).json({ error: 'Failed to create customer.' });
  }
});

// DELETE /installer/customers/:customerId
router.delete('/customers/:customerId', (req, res) => {
  try {
    const customer = db.prepare(
      'SELECT id FROM customers WHERE id = ? AND installerId = ?'
    ).get(req.params.customerId, req.user.id);
    if (!customer) return res.status(404).json({ error: 'Customer not found.' });

    db.prepare('DELETE FROM customers WHERE id = ?').run(req.params.customerId);
    return res.json({ message: 'Customer deleted.' });
  } catch (err) {
    console.error('[installer/customers/:id DELETE]', err);
    return res.status(500).json({ error: 'Failed to delete customer.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// PLANT-CUSTOMER ACCESS
// ─────────────────────────────────────────────────────────────────────────────

// POST /installer/plants/:plantId/access
router.post('/plants/:plantId/access', (req, res) => {
  try {
    if (!req.scope.canAccessPlant(req.params.plantId)) {
      return res.status(404).json({ error: 'Plant not found.' });
    }
    const { customerId } = req.body;
    if (!customerId) return res.status(400).json({ error: 'customerId is required.' });

    const customer = db.prepare(
      'SELECT id FROM customers WHERE id = ? AND installerId = ?'
    ).get(customerId, req.user.id);
    if (!customer) return res.status(404).json({ error: 'Customer not found.' });

    db.prepare(`
      INSERT OR IGNORE INTO plantCustomerAccess (plantId, customerId) VALUES (?, ?)
    `).run(req.params.plantId, customerId);

    return res.status(201).json({ message: 'Access granted.' });
  } catch (err) {
    console.error('[installer/plants/:id/access POST]', err);
    return res.status(500).json({ error: 'Failed to grant access.' });
  }
});

// DELETE /installer/plants/:plantId/access/:customerId
router.delete('/plants/:plantId/access/:customerId', (req, res) => {
  try {
    if (!req.scope.canAccessPlant(req.params.plantId)) {
      return res.status(404).json({ error: 'Plant not found.' });
    }
    db.prepare(
      'DELETE FROM plantCustomerAccess WHERE plantId = ? AND customerId = ?'
    ).run(req.params.plantId, req.params.customerId);
    return res.json({ message: 'Access revoked.' });
  } catch (err) {
    console.error('[installer/plants/:id/access/:cid DELETE]', err);
    return res.status(500).json({ error: 'Failed to revoke access.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// CSV UPLOAD
// POST /installer/plants/:plantId/upload
// ─────────────────────────────────────────────────────────────────────────────
router.post('/plants/:plantId/upload', upload.single('csv'), (req, res) => {
  try {
    if (!req.scope.canAccessPlant(req.params.plantId)) {
      return res.status(404).json({ error: 'Plant not found.' });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'CSV file is required.' });
    }

    const plant  = db.prepare('SELECT * FROM plants WHERE id = ?').get(req.params.plantId);
    const result = parseAndMap(req.file.buffer, req.params.plantId, req.user.id, req.file.originalname);

    if (result.status === 'mapped') {
      // Save readings immediately
      const saved = _upsertReadings(result.readings, req.params.plantId, result.mappingId, plant);
      return res.json({
        status:   'mapped',
        saved:    saved.length,
        mappingId: result.mappingId,
        readings: saved,
      });
    }

    // needs_confirmation — CSV buffer already saved to UPLOADS_DIR by parseAndMap
    return res.status(202).json({
      status:           'needs_confirmation',
      mappingId:        result.mappingId,
      suggestedMapping: result.suggestedMapping,
      unmapped:         result.unmapped,
      headers:          result.headers,
      sampleRow:        result.sampleRow,
      message:          'Column mapping requires your confirmation before readings can be saved.',
    });

  } catch (err) {
    console.error('[installer/upload]', err);
    return res.status(500).json({ error: err.message || 'Upload failed.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// CONFIRM MAPPING
// POST /installer/mappings/:mappingId/confirm
// Body: { finalMapping: { canonicalField: { sourceCol, multiplier } } }
// ─────────────────────────────────────────────────────────────────────────────
router.post('/mappings/:mappingId/confirm', (req, res) => {
  try {
    const { mappingId } = req.params;
    const { finalMapping, plantId } = req.body;

    if (!finalMapping) return res.status(400).json({ error: 'finalMapping is required.' });
    if (!plantId)      return res.status(400).json({ error: 'plantId is required.' });
    if (!req.scope.canAccessPlant(plantId)) {
      return res.status(404).json({ error: 'Plant not found.' });
    }

    // Confirm in registry
    formatRegistry.confirmMapping(mappingId, req.user.id, finalMapping);

    // Read pending file and process
    const pendingPath = path.join(UPLOADS_DIR, `${mappingId}_pending.dat`);
    if (!fs.existsSync(pendingPath)) {
      return res.status(404).json({ error: 'Pending file not found. Please re-upload.' });
    }

    const fileBuffer = fs.readFileSync(pendingPath);
    const filename   = fs.existsSync(pendingPath + '.meta') ? fs.readFileSync(pendingPath + '.meta', 'utf8') : '';
    const isExcel    = filename.toLowerCase().endsWith('.xlsx') || filename.toLowerCase().endsWith('.xls');
    
    let rows;
    if (isExcel) {
      const xlsx = require('xlsx');
      const workbook = xlsx.read(fileBuffer, { type: 'buffer', cellDates: true });
      rows = xlsx.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { defval: '' });
      rows = rows.map(r => {
        const nr = {};
        for (const [k, v] of Object.entries(r)) {
          nr[k.trim()] = (typeof v === 'string') ? v.trim() : v;
        }
        return nr;
      });
    } else {
      const { parse } = require('csv-parse/sync');
      rows = parse(fileBuffer, { columns: true, skip_empty_lines: true, trim: true, relax_column_count: true });
    }

    const { applyMapping: apply } = require('../mapper/columnMapper');
    const plant      = db.prepare('SELECT * FROM plants WHERE id = ?').get(plantId);
    const readings   = apply(rows, finalMapping, plantId, mappingId);
    const saved      = _upsertReadings(readings, plantId, mappingId, plant);

    // Clean up pending file
    fs.unlinkSync(pendingPath);
    if (fs.existsSync(pendingPath + '.meta')) fs.unlinkSync(pendingPath + '.meta');

    return res.json({ status: 'confirmed', saved: saved.length, readings: saved });
  } catch (err) {
    console.error('[installer/mappings/confirm]', err);
    return res.status(500).json({ error: err.message || 'Confirmation failed.' });
  }
});

// GET /installer/mappings
router.get('/mappings', (req, res) => {
  try {
    const pending = formatRegistry.getPendingMappings(req.user.id);
    return res.json({ mappings: pending });
  } catch (err) {
    console.error('[installer/mappings GET]', err);
    return res.status(500).json({ error: 'Failed to fetch mappings.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// READINGS
// ─────────────────────────────────────────────────────────────────────────────

// GET /installer/plants/:plantId/readings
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
    console.error('[installer/readings GET]', err);
    return res.status(500).json({ error: 'Failed to fetch readings.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// REPORTS
// ─────────────────────────────────────────────────────────────────────────────

// POST /installer/plants/:plantId/reports
// Generates an HTML report for a specific reading date.
router.post('/plants/:plantId/reports', (req, res) => {
  try {
    if (!req.scope.canAccessPlant(req.params.plantId)) {
      return res.status(404).json({ error: 'Plant not found.' });
    }
    const { date } = req.body;
    if (!date) return res.status(400).json({ error: 'date (YYYY-MM-DD) is required.' });

    const plant   = db.prepare('SELECT * FROM plants WHERE id = ?').get(req.params.plantId);
    const reading = db.prepare(
      'SELECT * FROM dailyReadings WHERE plantId = ? AND readingDate = ?'
    ).get(req.params.plantId, date);

    if (!reading) return res.status(404).json({ error: 'No reading found for that date.' });

    const hydratedReading = hydrateReading(reading);
    // Adapt for report engine (timestamp as Date)
    hydratedReading.timestamp = new Date(reading.readingDate);

    const html = generateReport(hydratedReading, plant);

    // Upsert into reportHistory
    const existingReport = db.prepare(
      'SELECT id FROM reportHistory WHERE plantId = ? AND reportDate = ?'
    ).get(req.params.plantId, date);

    let reportId;
    if (existingReport) {
      reportId = existingReport.id;
      db.prepare(`
        UPDATE reportHistory SET htmlContent = ?, generatedAt = CURRENT_TIMESTAMP, generatedBy = ?
        WHERE id = ?
      `).run(html, req.user.id, reportId);
    } else {
      reportId = crypto.randomUUID();
      db.prepare(`
        INSERT INTO reportHistory (id, plantId, reportDate, htmlContent, generatedBy)
        VALUES (?, ?, ?, ?, ?)
      `).run(reportId, req.params.plantId, date, html, req.user.id);
    }

    return res.status(201).json({ reportId, message: 'Report generated.' });
  } catch (err) {
    console.error('[installer/reports POST]', err);
    return res.status(500).json({ error: 'Failed to generate report.' });
  }
});

// GET /installer/plants/:plantId/reports
router.get('/plants/:plantId/reports', (req, res) => {
  try {
    if (!req.scope.canAccessPlant(req.params.plantId)) {
      return res.status(404).json({ error: 'Plant not found.' });
    }
    const reports = db.prepare(
      'SELECT id, plantId, reportDate, pdfPath, generatedAt FROM reportHistory WHERE plantId = ? ORDER BY reportDate DESC'
    ).all(req.params.plantId);
    return res.json({ reports });
  } catch (err) {
    console.error('[installer/reports list GET]', err);
    return res.status(500).json({ error: 'Failed to fetch reports.' });
  }
});

// GET /installer/reports/:reportId — view HTML
router.get('/reports/:reportId', (req, res) => {
  try {
    const report = db.prepare('SELECT * FROM reportHistory WHERE id = ?').get(req.params.reportId);
    if (!report) return res.status(404).json({ error: 'Report not found.' });
    if (!req.scope.canAccessPlant(report.plantId)) {
      return res.status(404).json({ error: 'Report not found.' });
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(report.htmlContent);
  } catch (err) {
    console.error('[installer/reports/:id GET]', err);
    return res.status(500).json({ error: 'Failed to retrieve report.' });
  }
});

// POST /installer/reports/:reportId/pdf — generate PDF
router.post('/reports/:reportId/pdf', async (req, res) => {
  try {
    const report = db.prepare('SELECT * FROM reportHistory WHERE id = ?').get(req.params.reportId);
    if (!report) return res.status(404).json({ error: 'Report not found.' });
    if (!req.scope.canAccessPlant(report.plantId)) {
      return res.status(404).json({ error: 'Report not found.' });
    }

    const plant   = db.prepare('SELECT * FROM plants WHERE id = ?').get(report.plantId);
    const reading = db.prepare(
      'SELECT * FROM dailyReadings WHERE plantId = ? AND readingDate = ?'
    ).get(report.plantId, report.reportDate);

    if (!reading) return res.status(404).json({ error: 'Reading data not found.' });

    const hydratedReading = hydrateReading(reading);
    hydratedReading.timestamp = new Date(reading.readingDate);

    const pdfFilename = `report_${report.id}.pdf`;
    const outputPath  = path.join(REPORTS_DIR, pdfFilename);

    await generatePdf(hydratedReading, plant, outputPath);

    // Update pdfPath in DB
    db.prepare('UPDATE reportHistory SET pdfPath = ? WHERE id = ?').run(pdfFilename, report.id);

    return res.download(outputPath, pdfFilename, (err) => {
      if (err) console.error('[pdf download]', err);
    });
  } catch (err) {
    console.error('[installer/reports/:id/pdf]', err);
    return res.status(500).json({ error: 'Failed to generate PDF.' });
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

/**
 * UPSERT canonical readings into dailyReadings table.
 * Returns the array of saved rows.
 */
function _upsertReadings(readings, plantId, mappingId, plant) {
  const saved = [];
  for (const r of readings) {
    const dateStr = r.timestamp instanceof Date
      ? r.timestamp.toISOString().slice(0, 10)
      : String(r.timestamp).slice(0, 10);

    const id = crypto.randomUUID();
    db.prepare(`
      INSERT INTO dailyReadings
        (id, plantId, readingDate, dailyYieldKwh, expectedYieldKwh, phaseVoltages, phaseCurrents,
         inverterTemp, prRatio, acFrequency, dcInputPower, acOutputPower, mappingId)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(plantId, readingDate) DO UPDATE SET
        dailyYieldKwh    = excluded.dailyYieldKwh,
        expectedYieldKwh = excluded.expectedYieldKwh,
        phaseVoltages    = excluded.phaseVoltages,
        phaseCurrents    = excluded.phaseCurrents,
        inverterTemp     = excluded.inverterTemp,
        prRatio          = excluded.prRatio,
        acFrequency      = excluded.acFrequency,
        dcInputPower     = excluded.dcInputPower,
        acOutputPower    = excluded.acOutputPower,
        mappingId        = excluded.mappingId,
        uploadedAt       = CURRENT_TIMESTAMP
    `).run(
      id,
      plantId,
      dateStr,
      r.dailyYieldKwh,
      r.expectedYieldKwh ?? null,
      JSON.stringify(r.phaseVoltages),
      JSON.stringify(r.phaseCurrents),
      r.inverterTemp   ?? null,
      r.prRatio        ?? null,
      r.acFrequency    ?? null,
      r.dcInputPower   ?? null,
      r.acOutputPower  ?? null,
      mappingId        ?? null,
    );

    saved.push({
      plantId,
      readingDate:   dateStr,
      dailyYieldKwh: r.dailyYieldKwh,
    });
  }
  return saved;
}

module.exports = router;
