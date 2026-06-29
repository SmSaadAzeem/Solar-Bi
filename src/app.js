'use strict';

require('dotenv').config();

const express      = require('express');
const cookieParser = require('cookie-parser');
const cors         = require('cors');
const path         = require('path');
const cron         = require('node-cron');

const { runMigrations }  = require('./db/database');
const { dailyLockSweep } = require('./payments/trialLockService');

// ── Routes ────────────────────────────────────────────────────────────────────
const authRouter      = require('./routes/auth');
const installerRouter = require('./routes/installer');
const customerRouter  = require('./routes/customer');
const adminRouter     = require('./routes/admin');

// ─────────────────────────────────────────────────────────────────────────────
// Run database migrations on startup
// ─────────────────────────────────────────────────────────────────────────────
try {
  runMigrations();
  console.log('✅ Database migrations applied.');
} catch (err) {
  console.error('❌ Migration failed:', err.message);
  process.exit(1);
}

// ─────────────────────────────────────────────────────────────────────────────
// Express app
// ─────────────────────────────────────────────────────────────────────────────
const app = express();

// ── Middleware ────────────────────────────────────────────────────────────────
app.use(cors({
  origin:      process.env.CORS_ORIGIN || true, // allow all origins in dev
  credentials: true,                            // needed for HttpOnly cookies
}));

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(cookieParser());

// ── Static files (frontend) ───────────────────────────────────────────────────
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
app.use(express.static(PUBLIC_DIR));

// ─────────────────────────────────────────────────────────────────────────────
// API Routes
// ─────────────────────────────────────────────────────────────────────────────
app.use('/auth',      authRouter);
app.use('/installer', installerRouter);
app.use('/customer',  customerRouter);
app.use('/admin',     adminRouter);

// ─────────────────────────────────────────────────────────────────────────────
// Health check
// ─────────────────────────────────────────────────────────────────────────────
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// ─────────────────────────────────────────────────────────────────────────────
// SPA fallback — serve index.html for any non-API route
// ─────────────────────────────────────────────────────────────────────────────
app.get('*', (req, res) => {
  const indexPath = path.join(PUBLIC_DIR, 'index.html');
  const { existsSync } = require('fs');
  if (existsSync(indexPath)) {
    return res.sendFile(indexPath);
  }
  return res.status(404).json({ error: 'Not found.' });
});

// ─────────────────────────────────────────────────────────────────────────────
// Global error handler
// ─────────────────────────────────────────────────────────────────────────────
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, _next) => {
  console.error('[unhandled error]', err);

  // Multer file size / type errors
  if (err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: 'File too large. Maximum size is 10 MB.' });
  }
  if (err.message && err.message.includes('Only .csv')) {
    return res.status(415).json({ error: err.message });
  }

  return res.status(500).json({ error: 'Internal server error.' });
});

// ─────────────────────────────────────────────────────────────────────────────
// Daily cron — lock sweep at midnight
// ─────────────────────────────────────────────────────────────────────────────
cron.schedule('0 0 * * *', () => {
  console.log('[cron] Running daily lock sweep...');
  try {
    dailyLockSweep();
  } catch (err) {
    console.error('[cron] Lock sweep error:', err.message);
  }
}, {
  timezone: 'UTC',
});

// ─────────────────────────────────────────────────────────────────────────────
// Start server
// ─────────────────────────────────────────────────────────────────────────────
const PORT = parseInt(process.env.PORT || '3000', 10);

app.listen(PORT, () => {
  console.log('');
  console.log('  ☀️  Solar BI server running');
  console.log(`  ➜  http://localhost:${PORT}`);
  console.log(`  ➜  ENV: ${process.env.NODE_ENV || 'development'}`);
  console.log('');
});

module.exports = app; // for testing
