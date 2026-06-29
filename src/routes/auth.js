'use strict';

const express  = require('express');
const bcrypt   = require('bcryptjs');
const jwt      = require('jsonwebtoken');
const crypto   = require('crypto');
require('dotenv').config();

const { db }                  = require('../db/database');
const authenticate            = require('../middleware/authenticate');
const { syncInstallerStatus } = require('../payments/trialLockService');

const router = express.Router();

const COOKIE_NAME = 'solar_bi_token';
const COOKIE_OPTS = {
  httpOnly: true,
  sameSite: 'lax',
  secure:   process.env.NODE_ENV === 'production',
  maxAge:   8 * 60 * 60 * 1000, // 8 hours in ms
};

// ─────────────────────────────────────────────────────────────────────────────
// POST /auth/login
// Accepts admin (by username), installer (by email), customer (by email).
// ─────────────────────────────────────────────────────────────────────────────
router.post('/login', (req, res) => {
  try {
    const { username, email, password } = req.body;

    if (!password) {
      return res.status(400).json({ error: 'Password is required.' });
    }

    // Determine identifier: username → try admin first; email → try installer then customer
    const identifier = username || email;
    if (!identifier) {
      return res.status(400).json({ error: 'username or email is required.' });
    }

    // ── 1. Try admin (by username) ──────────────────────────────────────────
    if (username) {
      const admin = db.prepare('SELECT * FROM admins WHERE username = ?').get(username);
      if (admin && bcrypt.compareSync(password, admin.passwordHash)) {
        const payload = {
          id:       admin.id,
          username: admin.username,
          role:     'admin',
        };
        const token = jwt.sign(payload, process.env.JWT_SECRET, {
          expiresIn: process.env.JWT_EXPIRES_IN || '8h',
        });
        res.cookie(COOKIE_NAME, token, COOKIE_OPTS);
        return res.json({
          role:     'admin',
          id:       admin.id,
          username: admin.username,
        });
      }
      // Fall through — maybe they used username field but are an installer
    }

    // ── 2. Try installer (by email) ─────────────────────────────────────────
    const emailToUse = email || username; // allow username field to carry an email
    const installer  = db.prepare('SELECT * FROM installers WHERE email = ?').get(emailToUse);

    if (installer && bcrypt.compareSync(password, installer.passwordHash)) {
      // Sync status before building JWT so token reflects current lock state
      const statusObj = syncInstallerStatus(installer.id);
      // Re-fetch installer after sync (status may have changed)
      const freshInstaller = db.prepare('SELECT * FROM installers WHERE id = ?').get(installer.id);

      const payload = {
        id:     freshInstaller.id,
        name:   freshInstaller.name,
        email:  freshInstaller.email,
        role:   'installer',
        status: freshInstaller.status,
      };
      const token = jwt.sign(payload, process.env.JWT_SECRET, {
        expiresIn: process.env.JWT_EXPIRES_IN || '8h',
      });
      res.cookie(COOKIE_NAME, token, COOKIE_OPTS);
      return res.json({
        role:          'installer',
        id:            freshInstaller.id,
        name:          freshInstaller.name,
        email:         freshInstaller.email,
        status:        freshInstaller.status,
        daysRemaining: statusObj.daysRemaining,
        message:       statusObj.message,
      });
    }

    // ── 3. Try customer (by email) ──────────────────────────────────────────
    const customer = db.prepare('SELECT * FROM customers WHERE email = ?').get(emailToUse);

    if (customer && bcrypt.compareSync(password, customer.passwordHash)) {
      const payload = {
        id:          customer.id,
        name:        customer.name,
        email:       customer.email,
        role:        'customer',
        installerId: customer.installerId,
      };
      const token = jwt.sign(payload, process.env.JWT_SECRET, {
        expiresIn: process.env.JWT_EXPIRES_IN || '8h',
      });
      res.cookie(COOKIE_NAME, token, COOKIE_OPTS);
      return res.json({
        role:  'customer',
        id:    customer.id,
        name:  customer.name,
        email: customer.email,
      });
    }

    // ── 4. No match ────────────────────────────────────────────────────────
    return res.status(401).json({ error: 'Invalid credentials.' });

  } catch (err) {
    console.error('[auth/login]', err);
    return res.status(500).json({ error: 'Login failed. Please try again.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /auth/logout
// ─────────────────────────────────────────────────────────────────────────────
router.post('/logout', (_req, res) => {
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure:   process.env.NODE_ENV === 'production',
  });
  return res.json({ message: 'Logged out successfully.' });
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /auth/me
// Returns the decoded JWT payload for the currently logged-in user.
// ─────────────────────────────────────────────────────────────────────────────
router.get('/me', authenticate, (req, res) => {
  return res.json({ user: req.user });
});

module.exports = router;
