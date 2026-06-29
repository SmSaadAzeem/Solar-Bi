'use strict';

const { parse }         = require('csv-parse/sync');
const stringSimilarity  = require('string-similarity');
const crypto            = require('crypto');
const path              = require('path');
const fs                = require('fs');
require('dotenv').config();

const { CanonicalDayReadingSchema } = require('../schema/canonical');
const { COLUMN_ALIASES, UNIT_PATTERNS, PHASE_PATTERNS } = require('./columnAliases');
const formatRegistry = require('./formatRegistry');

// ─────────────────────────────────────────────────────────────────────────────
// Config thresholds from env
// ─────────────────────────────────────────────────────────────────────────────
const AUTO_ACCEPT = parseFloat(process.env.MAPPER_AUTO_ACCEPT_THRESHOLD || '0.80');
const CONFIRM     = parseFloat(process.env.MAPPER_CONFIRM_THRESHOLD     || '0.50');
const UPLOADS_DIR = path.resolve(process.env.UPLOADS_DIR || './data/uploads');

// Canonical fields that are "phase-qualified" (i.e., have _1/_2/_3 variants)
const PHASE_FIELDS = new Set(['phaseVoltage', 'phaseCurrent']);

// Required canonical fields for auto-accept
const REQUIRED_FIELDS = ['dailyYieldKwh'];

// Flat alias lookup: alias string → { canonicalField }
let _flatAliases = null;
let _flatAliasList = null;

function buildFlatAliases() {
  if (_flatAliases) return;
  _flatAliases   = {};
  _flatAliasList = [];
  for (const [canonical, aliases] of Object.entries(COLUMN_ALIASES)) {
    for (const alias of aliases) {
      const key = alias.toLowerCase().trim();
      if (!_flatAliases[key]) {
        _flatAliases[key] = canonical;
        _flatAliasList.push(key);
      }
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// computeHeaderHash
// ─────────────────────────────────────────────────────────────────────────────
/**
 * Returns MD5 hash of sorted, lowercase headers joined by '|'.
 * @param {string[]} headers
 * @returns {string} hex md5
 */
function computeHeaderHash(headers) {
  const normalized = headers.map(h => h.toLowerCase().trim()).sort().join('|');
  return crypto.createHash('md5').update(normalized).digest('hex');
}

// ─────────────────────────────────────────────────────────────────────────────
// detectUnitMultiplier
// ─────────────────────────────────────────────────────────────────────────────
/**
 * Detect whether a column uses Wh (energy) instead of kWh and return
 * the appropriate multiplier (0.001 to convert Wh → kWh).
 * @param {string} columnName
 * @param {Array<string|number>} sampleValues
 * @returns {number} 1 or 0.001
 */
function detectUnitMultiplier(columnName, sampleValues) {
  const name = columnName.toLowerCase();

  // Explicit Wh unit in header
  if (UNIT_PATTERNS.wh.test(name) && !UNIT_PATTERNS.kwh.test(name)) {
    return 0.001;
  }

  // Explicit kWh unit → already in kWh
  if (UNIT_PATTERNS.kwh.test(name)) {
    return 1;
  }

  // Heuristic: if numeric values are consistently > 1000 for an energy field,
  // it's likely Wh
  if (sampleValues && sampleValues.length > 0) {
    const nums = sampleValues
      .map(v => parseFloat(String(v).replace(/,/g, '')))
      .filter(v => !isNaN(v));
    if (nums.length > 0) {
      const avg = nums.reduce((a, b) => a + b, 0) / nums.length;
      if (avg > 1000) return 0.001;
    }
  }

  return 1;
}

// ─────────────────────────────────────────────────────────────────────────────
// tryAutoMap
// ─────────────────────────────────────────────────────────────────────────────
/**
 * Attempt to map CSV headers to canonical fields.
 * @param {string[]} headers
 * @param {object} sampleRow  — first data row (for unit detection)
 * @returns {{ mapping: object, unmapped: string[], confidence: object }}
 */
function tryAutoMap(headers, sampleRow) {
  buildFlatAliases();

  const mapping    = {};
  const unmapped   = [];
  const confidence = {};

  for (const header of headers) {
    // Normalize: lowercase, strip parenthetical unit hints
    const normalized = header
      .toLowerCase()
      .replace(/\([^)]*\)/g, '')
      .replace(/\[[^\]]*\]/g, '')
      .trim();

    // ── Step 1: Exact alias match ────────────────────────────────────────────
    let canonicalField = _flatAliases[normalized] || _flatAliases[header.toLowerCase().trim()];
    let score = canonicalField ? 1.0 : 0;

    // ── Step 2: Fuzzy match if no exact ──────────────────────────────────────
    if (!canonicalField && _flatAliasList.length > 0) {
      const { bestMatch, bestMatchIndex } = stringSimilarity.findBestMatch(
        normalized,
        _flatAliasList,
      );
      score = bestMatch.rating;

      if (score >= CONFIRM) {
        // Resolve back to canonical field name
        canonicalField = _flatAliases[_flatAliasList[bestMatchIndex]];
      }
    }

    if (!canonicalField || score < CONFIRM) {
      unmapped.push(header);
      continue;
    }

    // ── Step 3: Phase resolution ──────────────────────────────────────────────
    // phaseVoltage_1/2/3 and phaseCurrent_1/2/3 need phase suffix
    const baseField = canonicalField.replace(/_[123]$/, '');
    if (PHASE_FIELDS.has(baseField)) {
      // Determine which phase from header text
      const lh = header.toLowerCase();
      let phaseNum = 1; // default
      if (PHASE_PATTERNS.phase3.test(lh)) phaseNum = 3;
      else if (PHASE_PATTERNS.phase2.test(lh)) phaseNum = 2;
      else if (PHASE_PATTERNS.phase1.test(lh)) phaseNum = 1;

      canonicalField = `${baseField}_${phaseNum}`;
    }

    // ── Step 4: Unit multiplier ───────────────────────────────────────────────
    const isEnergyField = canonicalField === 'dailyYieldKwh' ||
                          canonicalField === 'dcInputPower'  ||
                          canonicalField === 'acOutputPower';

    const sampleValues = sampleRow ? [sampleRow[header]] : [];
    const multiplier   = isEnergyField
      ? detectUnitMultiplier(header, sampleValues)
      : 1;

    // ── Step 5: Record mapping entry ─────────────────────────────────────────
    // Don't overwrite a high-confidence match with a lower-confidence one
    const existing = mapping[canonicalField];
    if (!existing || score > confidence[canonicalField]) {
      mapping[canonicalField] = {
        sourceCol:  header,
        multiplier,
        confidence: Math.round(score * 100) / 100,
      };
      confidence[canonicalField] = score;
    }
  }

  return { mapping, unmapped, confidence };
}

// ─────────────────────────────────────────────────────────────────────────────
// applyMapping
// ─────────────────────────────────────────────────────────────────────────────
/**
 * Apply a confirmed mapping to raw CSV rows.
 * Groups by date, aggregates multi-row days.
 * @param {object[]} rows        — raw CSV rows (csv-parse output)
 * @param {object}   mapping     — canonical field → { sourceCol, multiplier }
 * @param {string}   plantId
 * @param {string}   [mappingId]
 * @returns {object[]} array of valid CanonicalDayReading objects
 */
function applyMapping(rows, mapping, plantId, mappingId) {
  // Build reverse lookup: sourceCol → { canonicalField, multiplier }
  const colMap = {};
  for (const [field, def] of Object.entries(mapping)) {
    colMap[def.sourceCol] = { field, multiplier: def.multiplier || 1 };
  }

  // Find timestamp source column
  const tsEntry = mapping['timestamp'];
  const tsCol   = tsEntry ? tsEntry.sourceCol : null;

  // Fallback: look for any column whose name suggests a date/time
  function findTimestampCol(row) {
    if (tsCol && row[tsCol] !== undefined) return tsCol;
    for (const key of Object.keys(row)) {
      const lk = key.toLowerCase();
      if (/(time|date|day|timestamp|datetime)/.test(lk)) return key;
    }
    return null;
  }

  // ── Parse each row → { date, fields } ────────────────────────────────────
  const byDate = {}; // date string → { counts, sums }

  for (const row of rows) {
    // Detect timestamp column dynamically (first row may differ)
    const detectedTsCol = findTimestampCol(row);
    const rawDate = detectedTsCol ? row[detectedTsCol] : null;

    if (!rawDate) continue; // skip rows without a parseable date

    const parsed = new Date(rawDate);
    if (isNaN(parsed.getTime())) continue;

    // Normalise to YYYY-MM-DD string
    const dateStr = parsed.toISOString().slice(0, 10);

    if (!byDate[dateStr]) {
      byDate[dateStr] = {
        sums:   {},
        counts: {},
        first:  {},
      };
    }

    const bucket = byDate[dateStr];

    for (const [srcCol, { field, multiplier }] of Object.entries(colMap)) {
      if (field === 'timestamp') continue;
      const raw = row[srcCol];
      if (raw === undefined || raw === null || raw === '') continue;

      const num = parseFloat(String(raw).replace(/,/g, ''));
      if (isNaN(num)) continue;

      let val = num * multiplier;
      
      // If PR ratio is > 2, it is almost certainly a percentage (e.g. 70.5) instead of a fraction (0.705).
      // Normalize it to a fraction so downstream schema & reports work correctly.
      if (field === 'prRatio' && val > 2) {
        val = val / 100;
      }

      if (bucket.sums[field] === undefined) {
        bucket.sums[field]   = 0;
        bucket.counts[field] = 0;
      }
      bucket.sums[field]   += val;
      bucket.counts[field] += 1;
    }
  }

  // ── Aggregate and build CanonicalDayReading objects ───────────────────────
  const readings = [];

  for (const [dateStr, bucket] of Object.entries(byDate)) {
    const { sums, counts } = bucket;

    function sum(field)  { return sums[field] !== undefined ? sums[field] : undefined; }
    function avg(field)  {
      if (sums[field] === undefined) return undefined;
      return sums[field] / counts[field];
    }

    // Energy fields: SUM across rows in the same day
    const dailyYieldKwh = sum('dailyYieldKwh');
    if (dailyYieldKwh === undefined) continue; // must have energy

    // Voltage and current: AVERAGE
    const phaseVoltages = [
      avg('phaseVoltage_1'),
      avg('phaseVoltage_2'),
      avg('phaseVoltage_3'),
    ].filter(v => v !== undefined);

    const phaseCurrents = [
      avg('phaseCurrent_1'),
      avg('phaseCurrent_2'),
      avg('phaseCurrent_3'),
    ].filter(v => v !== undefined);

    if (phaseVoltages.length === 0) phaseVoltages.push(0);
    if (phaseCurrents.length === 0) phaseCurrents.push(0);

    const candidate = {
      plantId,
      timestamp:    new Date(dateStr),
      dailyYieldKwh,
      phaseVoltages,
      phaseCurrents,
      inverterTemp:  avg('inverterTemp'),
      prRatio:       avg('prRatio'),
      acFrequency:   avg('acFrequency'),
      dcInputPower:  sum('dcInputPower'),
      acOutputPower: sum('acOutputPower'),
      _mappingId:    mappingId,
    };

    // Strip undefined optional fields so Zod doesn't complain
    for (const k of ['inverterTemp', 'prRatio', 'acFrequency', 'dcInputPower', 'acOutputPower', '_mappingId']) {
      if (candidate[k] === undefined) delete candidate[k];
    }

    const result = CanonicalDayReadingSchema.safeParse(candidate);
    if (!result.success) {
      console.warn(`[mapper] Skipping invalid reading for ${dateStr}:`, result.error.flatten());
      continue;
    }

    readings.push(result.data);
  }

  return readings;
}

// ─────────────────────────────────────────────────────────────────────────────
// parseAndMap  — main entry point
// ─────────────────────────────────────────────────────────────────────────────
const xlsx = require('xlsx');

/**
 * Parse a CSV/Excel buffer and attempt to map it to canonical readings.
 *
 * @param {Buffer} fileBuffer
 * @param {string} plantId
 * @param {string} installerId
 * @param {string} [filename='']
 * @returns {object}
 */
function parseAndMap(fileBuffer, plantId, installerId, filename = '') {
  // ── Parse CSV or Excel ──────────────────────────────────────────────────────
  let rows;
  try {
    const isExcel = filename.toLowerCase().endsWith('.xlsx') || filename.toLowerCase().endsWith('.xls');
    if (isExcel) {
      const workbook = xlsx.read(fileBuffer, { type: 'buffer', cellDates: true });
      const firstSheetName = workbook.SheetNames[0];
      const worksheet = workbook.Sheets[firstSheetName];
      
      const rawRows = xlsx.utils.sheet_to_json(worksheet, { header: 1, defval: '' });
      let headerRowIndex = 0;
      for (let i = 0; i < Math.min(rawRows.length, 20); i++) {
        const row = rawRows[i];
        if (!Array.isArray(row)) continue;
        const validCells = row.filter(cell => typeof cell === 'string' && cell.trim() !== '');
        if (validCells.length >= 3) {
          const rowStr = row.join(' ').toLowerCase();
          if (/(yield|time|date|voltage|current|power|energy)/.test(rowStr)) {
            headerRowIndex = i;
            break;
          }
        }
      }

      const actualHeaders = rawRows[headerRowIndex];
      rows = [];
      for (let i = headerRowIndex + 1; i < rawRows.length; i++) {
        const rowArr = rawRows[i];
        if (!Array.isArray(rowArr) || rowArr.length === 0) continue;
        // Skip completely empty rows
        if (rowArr.every(c => c === '' || c === undefined || c === null)) continue;
        
        const obj = {};
        for (let j = 0; j < actualHeaders.length; j++) {
          let key = actualHeaders[j];
          if (typeof key === 'string') key = key.trim();
          if (key) {
            let val = rowArr[j];
            if (typeof val === 'string') val = val.trim();
            obj[key] = val !== undefined ? val : '';
          }
        }
        rows.push(obj);
      }
    } else {
      rows = parse(fileBuffer, {
        columns:           true,
        skip_empty_lines:  true,
        trim:              true,
        relax_column_count: true,
      });
    }
  } catch (err) {
    throw new Error(`Parse error: ${err.message}`);
  }

  if (!rows || rows.length === 0) {
    throw new Error('CSV file is empty or contains no data rows.');
  }

  const headers    = Object.keys(rows[0]);
  const headerHash = computeHeaderHash(headers);

  // ── Check format registry ──────────────────────────────────────────────────
  const existingFmt = formatRegistry.findByHash(headerHash);

  if (existingFmt) {
    if (existingFmt.confirmedAt) {
      // Already confirmed — apply directly
      formatRegistry.incrementUsage(existingFmt.id);
      const readings = applyMapping(rows, existingFmt.mapping, plantId, existingFmt.id);
      return { status: 'mapped', readings, mappingId: existingFmt.id };
    } else {
      // Draft exists — surface for confirmation
      return {
        status:           'needs_confirmation',
        mappingId:        existingFmt.id,
        suggestedMapping: existingFmt.mapping,
        unmapped:         existingFmt.unmapped,
        headers,
        sampleRow:        rows[0],
      };
    }
  }

  // ── New format — run auto-mapper ───────────────────────────────────────────
  const { mapping, unmapped, confidence } = tryAutoMap(headers, rows[0]);

  // Must have dailyYieldKwh. We no longer strictly require voltage/current
  // because some reports (like monthly PR reports) only provide yield and PR.
  const hasEnergy   = !!mapping['dailyYieldKwh'];
  const hasVoltage  = !!(mapping['phaseVoltage_1'] || mapping['phaseVoltage_2'] || mapping['phaseVoltage_3']);
  const hasCurrent  = !!(mapping['phaseCurrent_1'] || mapping['phaseCurrent_2'] || mapping['phaseCurrent_3']);
  const allHighConf = Object.values(confidence).every(s => s >= AUTO_ACCEPT);

  // If we have high confidence on what we DID map, and we at least have energy, auto-accept it!
  const canAutoAccept = hasEnergy && allHighConf;

  if (canAutoAccept) {
    // Save as confirmed immediately
    const mappingId = formatRegistry.saveMapping({
      headerHash,
      rawHeaders: headers,
      mapping,
      unmapped,
      installerId,
      sampleRow: rows[0],
    });
    formatRegistry.confirmMapping(mappingId, installerId, mapping);

    const readings = applyMapping(rows, mapping, plantId, mappingId);
    return { status: 'mapped', readings, mappingId };
  }

  // ── Save draft and request human confirmation ───────────────────────────────
  const mappingId = formatRegistry.saveMapping({
    headerHash,
    rawHeaders: headers,
    mapping,
    unmapped,
    installerId,
    sampleRow: rows[0],
  });

  // Persist the raw buffer for later re-processing after confirmation
  // We'll also save a simple metadata file so we know the original filename
  if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  const pendingPath = path.join(UPLOADS_DIR, `${mappingId}_pending.dat`);
  fs.writeFileSync(pendingPath, fileBuffer);
  fs.writeFileSync(pendingPath + '.meta', filename);

  return {
    status:           'needs_confirmation',
    mappingId,
    suggestedMapping: mapping,
    unmapped,
    headers,
    sampleRow:        rows[0],
  };
}

module.exports = {
  parseAndMap,
  computeHeaderHash,
  tryAutoMap,
  applyMapping,
  detectUnitMultiplier,
};
