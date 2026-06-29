'use strict';

const { db } = require('../db/database');

// ─────────────────────────────────────────────────────────────────────────────
// requireOwnership middleware
// Attaches req.scope with data-scoping helpers appropriate for the role.
//
// For 'installer': scopes to plants owned by req.user.id
// For 'customer':  scopes to plants granted via plantCustomerAccess
// For 'admin':     no restrictions (full access)
//
// req.scope exposes:
//   plantsWhere()          → SQL WHERE clause fragment + params
//   canAccessPlant(plantId) → boolean
// ─────────────────────────────────────────────────────────────────────────────
function requireOwnership(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required.' });
  }

  const { id: userId, role } = req.user;

  // ── Admin: no restrictions ───────────────────────────────────────────────
  if (role === 'admin') {
    req.scope = {
      plantsWhere() {
        return { clause: '1=1', params: [] };
      },
      canAccessPlant(_plantId) {
        return true;
      },
    };
    return next();
  }

  // ── Installer: owns plants directly ─────────────────────────────────────
  if (role === 'installer') {
    req.scope = {
      plantsWhere() {
        return { clause: 'installerId = ?', params: [userId] };
      },
      canAccessPlant(plantId) {
        const plant = db.prepare(
          'SELECT id FROM plants WHERE id = ? AND installerId = ?'
        ).get(plantId, userId);
        return !!plant;
      },
    };
    return next();
  }

  // ── Customer: granted access via plantCustomerAccess ────────────────────
  if (role === 'customer') {
    req.scope = {
      plantsWhere() {
        return {
          clause: 'id IN (SELECT plantId FROM plantCustomerAccess WHERE customerId = ?)',
          params: [userId],
        };
      },
      canAccessPlant(plantId) {
        const access = db.prepare(
          'SELECT 1 FROM plantCustomerAccess WHERE plantId = ? AND customerId = ?'
        ).get(plantId, userId);
        return !!access;
      },
    };
    return next();
  }

  // Unknown role
  return res.status(403).json({ error: 'Unknown role — access denied.' });
}

module.exports = requireOwnership;
