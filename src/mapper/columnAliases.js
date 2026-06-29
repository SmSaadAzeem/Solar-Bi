'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// COLUMN ALIASES DICTIONARY
// Maps canonical field names → array of known alias strings (lowercase).
// This is the knowledge base for the self-learning mapper.
// Brand coverage: Sungrow, Huawei FusionSolar, Growatt, SMA, Goodwe, Generic.
// ─────────────────────────────────────────────────────────────────────────────

const COLUMN_ALIASES = {

  // ── Energy yield (kWh) ─────────────────────────────────────────────────────
  dailyYieldKwh: [
    // Sungrow
    'daily yield(kwh)',
    'daily yield (kwh)',
    'daily yield',
    'e-day kwh',
    // Huawei FusionSolar
    'daily yield(kwh)',
    'yield (kwh)',
    'yield(kwh)',
    'energy yield today(kwh)',
    'energy yield today (kwh)',
    // Growatt
    'etoday(kwh)',
    'etoday (kwh)',
    'etoday',
    'energy today(kwh)',
    'energy today (kwh)',
    'energy today',
    // SMA
    'yield day.total (wh)',
    'yield day.total(wh)',
    'yield day (wh)',
    'yield day',
    'yieldday',
    // Goodwe
    'e-day(kwh)',
    'e-day (kwh)',
    'e-day',
    'eday',
    // Generic
    'daily generation',
    'daily generation (kwh)',
    'today generation',
    'today generation (kwh)',
    'daily output kwh',
    'daily output (kwh)',
    'solar yield',
    'solar yield (kwh)',
    'generation today',
    'generation today (kwh)',
    'kwh today',
    'today kwh',
    'output energy today',
    'day energy',
    'day energy (kwh)',
  ],

  // ── Phase voltages ─────────────────────────────────────────────────────────
  phaseVoltage_1: [
    // Sungrow
    'phase a voltage(v)',
    'phase a voltage (v)',
    'phase a voltage',
    'phase 1 voltage(v)',
    'phase 1 voltage (v)',
    'phase 1 voltage',
    // Huawei
    'grid voltage(v)',
    'grid voltage (v)',
    'grid voltage',
    'phase a grid voltage(v)',
    // Growatt
    'vpv1(v)',
    'vpv1 (v)',
    'vpv1',
    'vpv(v)',
    'vpv (v)',
    'vpv',
    'vac1(v)',
    'vac1 (v)',
    'vac1',
    // SMA
    'grid ms.u (v)',
    'grid ms.u(v)',
    'grid ms.u',
    'grid u (v)',
    'voltage l1 (v)',
    'voltage l1(v)',
    'voltage l1',
    // Goodwe
    'vac(v)',
    'vac (v)',
    'vac',
    // Generic
    'voltage',
    'voltage (v)',
    'ac voltage',
    'ac voltage (v)',
    'line voltage',
    'l1 voltage',
    'ua',
    'u1',
    'v1',
    'phase voltage',
  ],

  phaseVoltage_2: [
    'phase b voltage(v)',
    'phase b voltage (v)',
    'phase b voltage',
    'phase 2 voltage(v)',
    'phase 2 voltage (v)',
    'phase 2 voltage',
    'vpv2(v)',
    'vpv2 (v)',
    'vpv2',
    'vac2(v)',
    'vac2 (v)',
    'vac2',
    'voltage l2 (v)',
    'voltage l2(v)',
    'voltage l2',
    'l2 voltage',
    'ub',
    'u2',
    'v2',
  ],

  phaseVoltage_3: [
    'phase c voltage(v)',
    'phase c voltage (v)',
    'phase c voltage',
    'phase 3 voltage(v)',
    'phase 3 voltage (v)',
    'phase 3 voltage',
    'vac3(v)',
    'vac3 (v)',
    'vac3',
    'voltage l3 (v)',
    'voltage l3(v)',
    'voltage l3',
    'l3 voltage',
    'uc',
    'u3',
    'v3',
  ],

  // ── Phase currents ─────────────────────────────────────────────────────────
  phaseCurrent_1: [
    // Sungrow
    'phase a current(a)',
    'phase a current (a)',
    'phase a current',
    'phase 1 current(a)',
    'phase 1 current (a)',
    'phase 1 current',
    // Huawei
    'input current(a)',
    'input current (a)',
    'input current',
    'grid current(a)',
    'grid current (a)',
    'grid current',
    // Growatt
    'ipv(a)',
    'ipv (a)',
    'ipv',
    'ipv1(a)',
    'ipv1 (a)',
    'ipv1',
    'iac1(a)',
    'iac1 (a)',
    'iac1',
    // SMA
    'grid ms.i (a)',
    'grid ms.i(a)',
    'grid ms.i',
    'current l1 (a)',
    'current l1(a)',
    'current l1',
    // Goodwe
    'iac(a)',
    'iac (a)',
    'iac',
    // Generic
    'current',
    'current (a)',
    'ac current',
    'ac current (a)',
    'line current',
    'l1 current',
    'ia',
    'i1',
    'a1',
    'phase current',
  ],

  phaseCurrent_2: [
    'phase b current(a)',
    'phase b current (a)',
    'phase b current',
    'phase 2 current(a)',
    'phase 2 current (a)',
    'phase 2 current',
    'ipv2(a)',
    'ipv2 (a)',
    'ipv2',
    'iac2(a)',
    'iac2 (a)',
    'iac2',
    'current l2 (a)',
    'current l2(a)',
    'current l2',
    'l2 current',
    'ib',
    'i2',
    'a2',
  ],

  phaseCurrent_3: [
    'phase c current(a)',
    'phase c current (a)',
    'phase c current',
    'phase 3 current(a)',
    'phase 3 current (a)',
    'phase 3 current',
    'iac3(a)',
    'iac3 (a)',
    'iac3',
    'current l3 (a)',
    'current l3(a)',
    'current l3',
    'l3 current',
    'ic',
    'i3',
    'a3',
  ],

  // ── Temperature ───────────────────────────────────────────────────────────
  inverterTemp: [
    // Sungrow
    'inverter temperature',
    'inverter temperature (°c)',
    'inverter temperature(°c)',
    'inverter temp',
    // Huawei
    'device temperature',
    'device temperature (°c)',
    'device temperature(°c)',
    // Growatt
    'temperature',
    'temperature (°c)',
    'temperature(°c)',
    'temp',
    'temp (°c)',
    'temp(°c)',
    // SMA
    'temperature',
    // Goodwe
    'temperature',
    // Generic
    'internal temperature',
    'heatsink temperature',
    'ambient temperature',
    't_inv',
    'tinv',
    'inv temp',
    'heat sink temp',
  ],

  // ── Performance Ratio ─────────────────────────────────────────────────────
  prRatio: [
    'performance ratio',
    'performance ratio (%)',
    'pr ratio',
    'pr (%)',
    'pr(%)',
    'pr',
    'performance index',
    'system performance ratio',
    'pr value',
  ],

  // ── AC Frequency ──────────────────────────────────────────────────────────
  acFrequency: [
    'ac frequency',
    'ac frequency (hz)',
    'ac frequency(hz)',
    'frequency',
    'frequency (hz)',
    'frequency(hz)',
    'grid frequency',
    'grid frequency (hz)',
    'fac(hz)',
    'fac (hz)',
    'fac',
    'f(hz)',
    'freq',
    'net frequency',
  ],

  // ── DC Input Power ────────────────────────────────────────────────────────
  dcInputPower: [
    // Sungrow
    'total dc power(w)',
    'total dc power (w)',
    'total dc power(kw)',
    'total dc power (kw)',
    'dc power',
    'dc power (w)',
    'dc power (kw)',
    // Growatt
    'ppv(w)',
    'ppv (w)',
    'ppv',
    // Generic
    'dc input power',
    'dc input power (w)',
    'dc input power (kw)',
    'input power',
    'pv power',
    'solar power',
    'array power',
    'pdc',
  ],

  // ── AC Output Power ───────────────────────────────────────────────────────
  acOutputPower: [
    // Sungrow
    'active power(w)',
    'active power (w)',
    'active power(kw)',
    'active power (kw)',
    // Huawei
    'active power(kw)',
    'active power (kw)',
    // Growatt
    'pac(w)',
    'pac (w)',
    'pac(kw)',
    'pac (kw)',
    'pac',
    // Goodwe
    'pac(w)',
    'pac (w)',
    // Generic
    'ac output power',
    'ac output power (w)',
    'ac output power (kw)',
    'output power',
    'grid power',
    'export power',
    'pac',
    'p_ac',
  ],

  // ── Timestamp / Date ─────────────────────────────────────────────────────
  timestamp: [
    'time',
    'date',
    'datetime',
    'timestamp',
    'date time',
    'date/time',
    'record time',
    'collection time',
    'data time',
    'update time',
    'reading date',
    'reading time',
    'measurement time',
    'log time',
    'report date',
    'data date',
    'day',
  ],
};

// ─────────────────────────────────────────────────────────────────────────────
// UNIT PATTERNS
// Regex patterns to detect the unit embedded in a column header.
// ─────────────────────────────────────────────────────────────────────────────
const UNIT_PATTERNS = {
  wh:  /\(wh\)|\bwh\b/i,
  kwh: /\(kwh\)|\bkwh\b/i,
  w:   /\(w\)|\bw\b(?!h)/i,
  kw:  /\(kw\)|\bkw\b(?!h)/i,
  v:   /\(v\)|\bv(?:olt)?\b/i,
  a:   /\(a\)|\bamp(?:ere)?\b|\ba\b/i,
  hz:  /\(hz\)|\bhz\b/i,
  c:   /\(°c\)|\b°c\b|\bdegc\b/i,
};

// ─────────────────────────────────────────────────────────────────────────────
// PHASE PATTERNS
// Regex patterns to detect which phase (1/2/3 or A/B/C or L1/L2/L3) a column
// belongs to.
// ─────────────────────────────────────────────────────────────────────────────
const PHASE_PATTERNS = {
  phase1: /phase\s*[a1]|phase\s*1|l1\b|_1\b|\b1\b|phase a\b/i,
  phase2: /phase\s*[b2]|phase\s*2|l2\b|_2\b|\b2\b|phase b\b/i,
  phase3: /phase\s*[c3]|phase\s*3|l3\b|_3\b|\b3\b|phase c\b/i,
};

module.exports = { COLUMN_ALIASES, UNIT_PATTERNS, PHASE_PATTERNS };
