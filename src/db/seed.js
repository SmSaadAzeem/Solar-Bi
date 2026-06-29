'use strict';
require('dotenv').config();

const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { db, runMigrations } = require('./database');

// ── 1. Run migrations ────────────────────────────────────────────────────────
runMigrations();
console.log('✅ Migrations complete.');

// ── 2. Create required data directories ─────────────────────────────────────
const UPLOADS_DIR = path.resolve(process.env.UPLOADS_DIR || './data/uploads');
const REPORTS_DIR = path.resolve(process.env.REPORTS_DIR || './data/reports');

for (const dir of [UPLOADS_DIR, REPORTS_DIR]) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
    console.log(`📁 Created directory: ${dir}`);
  }
}

// ── 3. Check if admin already seeded ─────────────────────────────────────────
const existingAdmin = db.prepare('SELECT id FROM admins LIMIT 1').get();

if (existingAdmin) {
  console.log('ℹ️  Admin already seeded. Nothing to do.');
  process.exit(0);
}

// ── 4. Validate env credentials ───────────────────────────────────────────────
const ADMIN_USERNAME = process.env.ADMIN_USERNAME;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

if (!ADMIN_USERNAME || !ADMIN_PASSWORD) {
  console.error('❌ ADMIN_USERNAME and ADMIN_PASSWORD must be set in .env');
  process.exit(1);
}

if (ADMIN_PASSWORD === 'CHANGE_ME_IMMEDIATELY') {
  console.error('❌ Please change the default ADMIN_PASSWORD in your .env file before seeding!');
  process.exit(1);
}

// ── 5. Hash password ──────────────────────────────────────────────────────────
const rounds = parseInt(process.env.BCRYPT_ROUNDS || '12', 10);
const passwordHash = bcrypt.hashSync(ADMIN_PASSWORD, rounds);

// ── 6. Insert admin record ────────────────────────────────────────────────────
const adminId = crypto.randomUUID();

try {
  db.prepare(
    'INSERT INTO admins (id, username, passwordHash) VALUES (?, ?, ?)'
  ).run(adminId, ADMIN_USERNAME, passwordHash);

  console.log(`✅ Admin account created:`);
  console.log(`   Username : ${ADMIN_USERNAME}`);
  console.log(`   ID       : ${adminId}`);
  console.log(`   Rounds   : ${rounds}`);
  console.log('');
  console.log('🔐 Keep your credentials safe and delete this seed output from logs.');
} catch (err) {
  console.error('❌ Failed to insert admin:', err.message);
  process.exit(1);
}
