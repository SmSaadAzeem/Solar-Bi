-- Solar BI — SQLite Schema (Postgres-compatible types used where possible)
-- Run via: node src/db/seed.js  (which calls this file and seeds the admin account)
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- ─────────────────────────────────────────────────────────────
-- ADMINS
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS admins (
  id           TEXT PRIMARY KEY,
  username     TEXT NOT NULL UNIQUE,
  passwordHash TEXT NOT NULL,
  createdAt    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- ─────────────────────────────────────────────────────────────
-- INSTALLERS
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS installers (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  email        TEXT NOT NULL UNIQUE,
  passwordHash TEXT NOT NULL,
  createdAt    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  trialEndsAt  DATETIME NOT NULL,
  paidUntil    DATETIME,
  status       TEXT NOT NULL DEFAULT 'trial'
               CHECK(status IN ('trial', 'active', 'locked'))
);
CREATE INDEX IF NOT EXISTS idx_installers_status ON installers(status);
CREATE INDEX IF NOT EXISTS idx_installers_email  ON installers(email);

-- ─────────────────────────────────────────────────────────────
-- CUSTOMERS  (end-customers, login by email)
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS customers (
  id           TEXT PRIMARY KEY,
  installerId  TEXT NOT NULL REFERENCES installers(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  email        TEXT NOT NULL UNIQUE,
  passwordHash TEXT NOT NULL,
  createdAt    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_customers_installer ON customers(installerId);
CREATE INDEX IF NOT EXISTS idx_customers_email     ON customers(email);

-- ─────────────────────────────────────────────────────────────
-- PLANTS
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS plants (
  id           TEXT PRIMARY KEY,
  installerId  TEXT NOT NULL REFERENCES installers(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  location     TEXT,
  brand        TEXT,
  capacityKwp  REAL,       -- kWp — used for expected yield calculation
  peakSunHours REAL,       -- average peak-sun-hours/day for this location
  createdAt    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_plants_installer ON plants(installerId);

-- ─────────────────────────────────────────────────────────────
-- PLANT-CUSTOMER ACCESS  (M:M)
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS plantCustomerAccess (
  plantId    TEXT NOT NULL REFERENCES plants(id)    ON DELETE CASCADE,
  customerId TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  grantedAt  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (plantId, customerId)
);
CREATE INDEX IF NOT EXISTS idx_pca_customer ON plantCustomerAccess(customerId);

-- ─────────────────────────────────────────────────────────────
-- FORMAT MAPPINGS  (self-learning mapper store)
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS formatMappings (
  id           TEXT PRIMARY KEY,
  headerHash   TEXT NOT NULL UNIQUE,           -- MD5 of sorted lowercase headers
  rawHeaders   TEXT NOT NULL,                  -- JSON array — original column names
  mapping      TEXT NOT NULL,                  -- JSON: { canonicalField: { sourceCol, unitHint, multiplier } }
  unmapped     TEXT NOT NULL DEFAULT '[]',     -- JSON array of columns that couldn't be mapped
  installerId  TEXT REFERENCES installers(id) ON DELETE SET NULL, -- NULL = global
  confirmedAt  DATETIME,                        -- NULL = auto-only, not yet human-confirmed
  confirmedBy  TEXT REFERENCES installers(id) ON DELETE SET NULL,
  promoted     INTEGER NOT NULL DEFAULT 0,     -- 1 = promoted to global by admin
  timesUsed    INTEGER NOT NULL DEFAULT 1,
  lastUsedAt   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  sampleRow    TEXT,                            -- JSON — first data row for review
  createdAt    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_mappings_hash      ON formatMappings(headerHash);
CREATE INDEX IF NOT EXISTS idx_mappings_installer ON formatMappings(installerId);
CREATE INDEX IF NOT EXISTS idx_mappings_promoted  ON formatMappings(promoted);

-- ─────────────────────────────────────────────────────────────
-- DAILY READINGS  (canonical, brand-agnostic)
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS dailyReadings (
  id               TEXT PRIMARY KEY,
  plantId          TEXT NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  readingDate      TEXT NOT NULL,             -- YYYY-MM-DD (one row per plant per day)
  dailyYieldKwh    REAL NOT NULL,
  expectedYieldKwh REAL,
  phaseVoltages    TEXT NOT NULL,             -- JSON array [V1, V2?, V3?]
  phaseCurrents    TEXT NOT NULL,             -- JSON array [I1, I2?, I3?]
  inverterTemp     REAL,
  prRatio          REAL,
  acFrequency      REAL,
  dcInputPower     REAL,                      -- kW
  acOutputPower    REAL,                      -- kW
  mappingId        TEXT REFERENCES formatMappings(id) ON DELETE SET NULL,
  uploadedAt       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(plantId, readingDate)
);
CREATE INDEX IF NOT EXISTS idx_readings_plant_date ON dailyReadings(plantId, readingDate DESC);

-- ─────────────────────────────────────────────────────────────
-- REPORT HISTORY
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS reportHistory (
  id          TEXT PRIMARY KEY,
  plantId     TEXT NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  reportDate  TEXT NOT NULL,              -- YYYY-MM-DD (the day the report covers)
  htmlContent TEXT NOT NULL,
  pdfPath     TEXT,                       -- relative path, set after PDF is generated
  generatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  generatedBy TEXT NOT NULL REFERENCES installers(id) ON DELETE CASCADE,
  UNIQUE(plantId, reportDate)
);
CREATE INDEX IF NOT EXISTS idx_reports_plant ON reportHistory(plantId, reportDate DESC);

-- ─────────────────────────────────────────────────────────────
-- PAYMENTS  (manual payment log)
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS payments (
  id          TEXT PRIMARY KEY,
  installerId TEXT NOT NULL REFERENCES installers(id) ON DELETE CASCADE,
  amount      REAL NOT NULL,              -- PKR
  method      TEXT NOT NULL,             -- 'bank_transfer'|'jazzcash'|'easypaisa'|'cash'|'other'
  paidAt      DATETIME NOT NULL,
  periodStart DATETIME NOT NULL,
  periodEnd   DATETIME NOT NULL,         -- paidUntil is set to MAX(paidUntil, periodEnd)
  notes       TEXT,
  recordedBy  TEXT NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
  createdAt   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_payments_installer ON payments(installerId, paidAt DESC);
