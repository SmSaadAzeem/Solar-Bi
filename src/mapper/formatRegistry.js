'use strict';

const { db } = require('../db/database');
const crypto = require('crypto');

// ─────────────────────────────────────────────────────────────────────────────
// FORMAT REGISTRY — CRUD for formatMappings table
// All operations use better-sqlite3 synchronous API.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Look up a mapping by the MD5 hash of a CSV's sorted headers.
 * @param {string} headerHash
 * @returns {object|null}
 */
function findByHash(headerHash) {
  const row = db.prepare(
    'SELECT * FROM formatMappings WHERE headerHash = ?'
  ).get(headerHash);
  return row ? hydrate(row) : null;
}

/**
 * Persist a newly-discovered (unconfirmed) mapping to the DB.
 * @param {object} opts
 * @param {string} opts.headerHash
 * @param {string[]} opts.rawHeaders
 * @param {object} opts.mapping
 * @param {string[]} opts.unmapped
 * @param {string|null} opts.installerId
 * @param {object|null} opts.sampleRow
 * @returns {string} new mapping id
 */
function saveMapping({ headerHash, rawHeaders, mapping, unmapped, installerId, sampleRow }) {
  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO formatMappings
      (id, headerHash, rawHeaders, mapping, unmapped, installerId, sampleRow, timesUsed, lastUsedAt, createdAt)
    VALUES
      (?, ?, ?, ?, ?, ?, ?, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
  `).run(
    id,
    headerHash,
    JSON.stringify(rawHeaders),
    JSON.stringify(mapping),
    JSON.stringify(unmapped),
    installerId || null,
    sampleRow ? JSON.stringify(sampleRow) : null,
  );
  return id;
}

/**
 * Mark a mapping as confirmed by a human installer.
 * @param {string} mappingId
 * @param {string} installerId  — who confirmed
 * @param {object} finalMapping — the mapping object after installer edits
 */
function confirmMapping(mappingId, installerId, finalMapping) {
  const result = db.prepare(`
    UPDATE formatMappings
    SET confirmedAt = CURRENT_TIMESTAMP,
        confirmedBy = ?,
        mapping     = ?
    WHERE id = ?
  `).run(installerId, JSON.stringify(finalMapping), mappingId);

  if (result.changes === 0) {
    throw new Error(`Mapping ${mappingId} not found or already confirmed`);
  }
}

/**
 * Promote a mapping to global (visible to all installers).
 * Clears installerId so it becomes a shared template.
 * @param {string} mappingId
 */
function promoteToGlobal(mappingId) {
  const result = db.prepare(`
    UPDATE formatMappings
    SET promoted = 1, installerId = NULL
    WHERE id = ?
  `).run(mappingId);

  if (result.changes === 0) {
    throw new Error(`Mapping ${mappingId} not found`);
  }
}

/**
 * Increment usage counter and update lastUsedAt timestamp.
 * Call this every time a confirmed mapping is applied to a new CSV.
 * @param {string} mappingId
 */
function incrementUsage(mappingId) {
  db.prepare(`
    UPDATE formatMappings
    SET timesUsed  = timesUsed + 1,
        lastUsedAt = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(mappingId);
}

/**
 * Get all unconfirmed (draft) mappings belonging to a specific installer,
 * plus any global unconfirmed mappings (installerId IS NULL and promoted = 0).
 * @param {string} installerId
 * @returns {object[]}
 */
function getPendingMappings(installerId) {
  const rows = db.prepare(`
    SELECT * FROM formatMappings
    WHERE confirmedAt IS NULL
      AND (installerId = ? OR installerId IS NULL)
    ORDER BY createdAt DESC
  `).all(installerId);

  return rows.map(hydrate);
}

/**
 * Get all mappings with installer name joined.
 * Used by admin panel.
 * @returns {object[]}
 */
function getAllMappings() {
  const rows = db.prepare(`
    SELECT fm.*,
           i.name  AS installerName,
           i.email AS installerEmail
    FROM formatMappings fm
    LEFT JOIN installers i ON i.id = fm.installerId
    ORDER BY fm.createdAt DESC
  `).all();

  return rows.map(hydrate);
}

/**
 * Parse JSON columns from a raw DB row.
 * @param {object} row
 * @returns {object}
 */
function hydrate(row) {
  return {
    ...row,
    rawHeaders: safeJson(row.rawHeaders, []),
    mapping:    safeJson(row.mapping, {}),
    unmapped:   safeJson(row.unmapped, []),
    sampleRow:  safeJson(row.sampleRow, null),
  };
}

function safeJson(str, fallback) {
  if (!str) return fallback;
  try { return JSON.parse(str); } catch { return fallback; }
}

module.exports = {
  findByHash,
  saveMapping,
  confirmMapping,
  promoteToGlobal,
  incrementUsage,
  getPendingMappings,
  getAllMappings,
};
