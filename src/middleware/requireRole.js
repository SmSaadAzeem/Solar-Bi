'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// requireRole middleware factory
// Usage: router.use(requireRole('admin'))
//        router.use(requireRole('installer', 'admin'))
// Expects authenticate to have run first (req.user must be set).
// ─────────────────────────────────────────────────────────────────────────────
function requireRole(...roles) {
  return function (req, res, next) {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        error: `Access denied. Required role: ${roles.join(' or ')}.`,
      });
    }

    next();
  };
}

module.exports = requireRole;
