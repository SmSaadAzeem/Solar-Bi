// src/schema/canonical.js
// ─────────────────────────────────────────────────────────────
// The ONLY shape the report engine ever consumes.
// All brand adapters/mappers must produce data conforming to this schema.
// Nothing downstream knows which brand the source data came from.
// ─────────────────────────────────────────────────────────────
'use strict';

const { z } = require('zod');

const CanonicalDayReadingSchema = z.object({
  // ── Identity ────────────────────────────────────────────
  plantId:          z.string().min(1),
  timestamp:        z.coerce.date(),        // The calendar day (will be normalised to midnight)

  // ── Energy ──────────────────────────────────────────────
  dailyYieldKwh:    z.number().nonnegative(),
  expectedYieldKwh: z.number().nonnegative().optional(),

  // ── Per-phase electrical (arrays length 1–3) ───────────
  phaseVoltages:    z.array(z.number().nonnegative()).min(1).max(3),
  phaseCurrents:    z.array(z.number().nonnegative()).min(1).max(3),

  // ── Optional sensor readings ───────────────────────────
  inverterTemp:     z.number().optional(),           // °C
  prRatio:          z.number().min(0).max(2).optional(), // Performance Ratio 0–1 (can exceed 1 rarely)
  acFrequency:      z.number().optional(),           // Hz
  dcInputPower:     z.number().nonnegative().optional(), // kW
  acOutputPower:    z.number().nonnegative().optional(), // kW

  // ── Audit metadata (injected by mapper, NOT stored as canonical) ──
  _sourceBrand:     z.string().optional(),
  _mappingId:       z.string().optional(),
});

// Schema for a batch of readings from a single CSV upload (multi-day support)
const CanonicalDayReadingBatchSchema = z.array(CanonicalDayReadingSchema).min(1);

// Derived metrics — computed by report engine, not stored in canonical schema
// Provided here as a type reference for the report engine output
const DerivedMetricsSchema = z.object({
  variance:         z.number(),          // dailyYieldKwh - expectedYieldKwh
  variancePct:      z.number().optional(), // variance / expectedYieldKwh * 100
  prRatioComputed:  z.number().optional(), // computed if not in source
  avgVoltage:       z.number(),          // mean of phaseVoltages
  avgCurrent:       z.number(),          // mean of phaseCurrents
  totalPower:       z.number().optional(), // sum of phase power if available
});

module.exports = {
  CanonicalDayReadingSchema,
  CanonicalDayReadingBatchSchema,
  DerivedMetricsSchema,
};
