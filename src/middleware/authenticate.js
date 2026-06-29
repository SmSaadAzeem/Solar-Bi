'use strict';

const jwt = require('jsonwebtoken');
require('dotenv').config();

// ─────────────────────────────────────────────────────────────────────────────
// authenticate middleware
// Reads JWT from the 'solar_bi_token' HttpOnly cookie.
// On success: sets req.user = decoded payload, calls next().
// On failure: 401.
// ─────────────────────────────────────────────────────────────────────────────
function authenticate(req, res, next) {
  const token = req.cookies && req.cookies['solar_bi_token'];

  if (!token) {
    return res.status(401).json({ error: 'Authentication required. Please log in.' });
  }

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    req.user = payload;
    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Session expired. Please log in again.' });
    }
    return res.status(401).json({ error: 'Invalid session token.' });
  }
}

module.exports = authenticate;
