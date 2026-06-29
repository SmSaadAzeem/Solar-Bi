'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// REPORT ENGINE — Brand-agnostic HTML report generator
// Consumes CanonicalDayReading + Plant record; produces client-ready HTML.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Compute derived metrics from a canonical reading and a plant config.
 * @param {object} reading — CanonicalDayReading
 * @param {object} plant   — plant DB row
 * @returns {object}
 */
function computeDerivedMetrics(reading, plant) {
  const phaseVoltages = reading.phaseVoltages || [];
  const phaseCurrents = reading.phaseCurrents || [];

  const avgVoltage = phaseVoltages.length
    ? phaseVoltages.reduce((a, b) => a + b, 0) / phaseVoltages.length
    : 0;

  const avgCurrent = phaseCurrents.length
    ? phaseCurrents.reduce((a, b) => a + b, 0) / phaseCurrents.length
    : 0;

  // PR Ratio
  const prRatioComputed = reading.prRatio !== undefined
    ? reading.prRatio
    : (plant && plant.capacityKwp && plant.peakSunHours
        ? reading.dailyYieldKwh / (plant.capacityKwp * plant.peakSunHours)
        : undefined);

  // Expected yield
  const expectedYieldKwh = reading.expectedYieldKwh !== undefined
    ? reading.expectedYieldKwh
    : (plant && plant.capacityKwp && plant.peakSunHours
        ? plant.capacityKwp * plant.peakSunHours
        : undefined);

  const variance    = expectedYieldKwh !== undefined ? reading.dailyYieldKwh - expectedYieldKwh : null;
  const variancePct = variance !== null && expectedYieldKwh ? (variance / expectedYieldKwh) * 100 : null;

  const totalPower = phaseVoltages.length === phaseCurrents.length && phaseVoltages.length > 0
    ? phaseVoltages.reduce((sum, v, i) => sum + v * (phaseCurrents[i] || 0), 0) / 1000
    : undefined;

  return {
    avgVoltage,
    avgCurrent,
    prRatioComputed,
    expectedYieldKwh,
    variance,
    variancePct,
    totalPower,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// SVG bar chart helper
// ─────────────────────────────────────────────────────────────────────────────
function buildBarChart(labels, values, color, unit, title) {
  if (!values || values.length === 0) return '';

  const W = 460, H = 220;
  const padL = 55, padR = 20, padT = 35, padB = 45;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;

  const maxVal = Math.max(...values, 0.001);
  const barW   = Math.floor(chartW / values.length) - 10;
  const barGap = 10;

  const gridLines = 4;
  let gridSvg = '';
  for (let i = 0; i <= gridLines; i++) {
    const y = padT + (chartH / gridLines) * i;
    const v = maxVal - (maxVal / gridLines) * i;
    gridSvg += `
      <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#2a3a5c" stroke-width="1" stroke-dasharray="4,3"/>
      <text x="${padL - 6}" y="${y + 4}" font-size="10" fill="#8899bb" text-anchor="end">${v.toFixed(1)}</text>`;
  }

  let barsSvg = '';
  values.forEach((v, i) => {
    const barH  = chartH * (v / maxVal);
    const x     = padL + i * (barW + barGap) + barGap / 2;
    const y     = padT + chartH - barH;
    const label = labels[i] || `L${i + 1}`;
    barsSvg += `
      <rect x="${x}" y="${y}" width="${barW}" height="${barH}" fill="${color}" rx="4" opacity="0.9"/>
      <text x="${x + barW / 2}" y="${y - 6}" font-size="11" fill="#e2eaff" text-anchor="middle">${v.toFixed(2)}</text>
      <text x="${x + barW / 2}" y="${H - padB + 16}" font-size="11" fill="#8899bb" text-anchor="middle">${label}</text>`;
  });

  return `
  <div class="chart-wrap">
    <div class="chart-title">${title}</div>
    <svg viewBox="0 0 ${W} ${H}" width="100%" xmlns="http://www.w3.org/2000/svg">
      <!-- Axes -->
      <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + chartH}" stroke="#3a4f7c" stroke-width="1.5"/>
      <line x1="${padL}" y1="${padT + chartH}" x2="${W - padR}" y2="${padT + chartH}" stroke="#3a4f7c" stroke-width="1.5"/>
      <!-- Y unit label -->
      <text x="14" y="${padT + chartH / 2}" font-size="11" fill="#8899bb" text-anchor="middle"
            transform="rotate(-90,14,${padT + chartH / 2})">${unit}</text>
      ${gridSvg}
      ${barsSvg}
    </svg>
  </div>`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Variance badge
// ─────────────────────────────────────────────────────────────────────────────
function varianceBadge(pct) {
  if (pct === null || pct === undefined) return '<span class="badge badge-neutral">N/A</span>';
  const cls   = pct >= 0 ? 'badge-up' : 'badge-down';
  const arrow = pct >= 0 ? '▲' : '▼';
  return `<span class="badge ${cls}">${arrow} ${Math.abs(pct).toFixed(1)}%</span>`;
}

// ─────────────────────────────────────────────────────────────────────────────
// generateReport  — main export
// ─────────────────────────────────────────────────────────────────────────────
/**
 * Generate a complete, self-contained HTML report.
 * @param {object} reading — CanonicalDayReading
 * @param {object} plant   — plant DB row
 * @returns {string} HTML string
 */
function generateReport(reading, plant) {
  const metrics = computeDerivedMetrics(reading, plant);

  const dateStr   = reading.timestamp instanceof Date
    ? reading.timestamp.toISOString().slice(0, 10)
    : String(reading.timestamp).slice(0, 10);

  const brand     = plant.brand || 'Unknown Brand';
  const plantName = plant.name  || 'Solar Plant';
  const location  = plant.location || '—';
  const capacity  = plant.capacityKwp != null ? `${plant.capacityKwp} kWp` : '—';

  const voltageLabels = reading.phaseVoltages.map((_, i) => `Phase ${i + 1}`);
  const currentLabels = reading.phaseCurrents.map((_, i) => `Phase ${i + 1}`);

  const voltageChart = buildBarChart(voltageLabels, reading.phaseVoltages, '#4c8eff', 'V (Volts)',  'Phase Voltages');
  const currentChart = buildBarChart(currentLabels, reading.phaseCurrents, '#ffb347', 'A (Amps)',   'Phase Currents');

  const prDisplay = metrics.prRatioComputed !== undefined
    ? (metrics.prRatioComputed * 100).toFixed(1) + '%'
    : 'N/A';

  const expDisplay = metrics.expectedYieldKwh !== undefined
    ? metrics.expectedYieldKwh.toFixed(2) + ' kWh'
    : 'N/A';

  // Phase table rows
  const maxPhases = Math.max(reading.phaseVoltages.length, reading.phaseCurrents.length);
  let phaseRows = '';
  for (let i = 0; i < maxPhases; i++) {
    const v = reading.phaseVoltages[i] !== undefined ? reading.phaseVoltages[i].toFixed(2) + ' V' : '—';
    const c = reading.phaseCurrents[i] !== undefined ? reading.phaseCurrents[i].toFixed(2) + ' A' : '—';
    phaseRows += `
        <tr>
          <td><span class="phase-badge">Phase ${i + 1}</span></td>
          <td>${v}</td>
          <td>${c}</td>
        </tr>`;
  }

  const generatedAt = new Date().toUTCString();

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Solar Plant Report — ${plantName} — ${dateStr}</title>
  <meta name="description" content="Daily solar plant performance report for ${plantName} on ${dateStr}">
  <style>
    /* ── Reset & Base ─────────────────────────────────────────── */
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    html { font-size: 16px; }
    body {
      font-family: 'Segoe UI', system-ui, -apple-system, sans-serif;
      background: #0b1120;
      color: #c8d8f0;
      min-height: 100vh;
      padding: 24px 16px 48px;
    }

    /* ── Page Wrapper ─────────────────────────────────────────── */
    .page {
      max-width: 860px;
      margin: 0 auto;
    }

    /* ── Header ───────────────────────────────────────────────── */
    .report-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      padding: 28px 32px;
      background: linear-gradient(135deg, #0f2044 0%, #162b5c 100%);
      border-radius: 16px 16px 0 0;
      border: 1px solid #1e3a7c;
      border-bottom: none;
    }
    .header-left h1 {
      font-size: 1.6rem;
      font-weight: 700;
      color: #e8f0ff;
      letter-spacing: -0.5px;
    }
    .header-left .subtitle {
      margin-top: 4px;
      font-size: 0.875rem;
      color: #7a99cc;
    }
    .header-right {
      text-align: right;
    }
    .brand-badge {
      display: inline-block;
      padding: 5px 14px;
      background: rgba(76,142,255,0.15);
      border: 1px solid #4c8eff66;
      border-radius: 20px;
      font-size: 0.8rem;
      font-weight: 600;
      color: #6aabff;
      letter-spacing: 0.5px;
      text-transform: uppercase;
    }
    .report-date {
      margin-top: 8px;
      font-size: 0.85rem;
      color: #8899bb;
    }

    /* ── Body Card ────────────────────────────────────────────── */
    .report-body {
      background: #111d35;
      border: 1px solid #1e3a7c;
      border-top: none;
      border-radius: 0 0 16px 16px;
      padding: 32px;
    }

    /* ── Section title ────────────────────────────────────────── */
    .section-title {
      font-size: 0.7rem;
      font-weight: 700;
      letter-spacing: 1.5px;
      text-transform: uppercase;
      color: #4c8eff;
      margin-bottom: 14px;
      padding-bottom: 8px;
      border-bottom: 1px solid #1e3a7c;
    }

    /* ── KPI Cards ────────────────────────────────────────────── */
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
      gap: 16px;
      margin-bottom: 36px;
    }
    .kpi-card {
      background: linear-gradient(135deg, #0f1e3a 0%, #152645 100%);
      border: 1px solid #1e3a6c;
      border-radius: 12px;
      padding: 20px 18px;
      position: relative;
      overflow: hidden;
    }
    .kpi-card::before {
      content: '';
      position: absolute;
      top: 0; left: 0; right: 0;
      height: 2px;
      background: linear-gradient(90deg, #4c8eff, #7a4fff);
    }
    .kpi-label {
      font-size: 0.72rem;
      font-weight: 600;
      letter-spacing: 0.8px;
      text-transform: uppercase;
      color: #6a88bb;
    }
    .kpi-value {
      margin-top: 8px;
      font-size: 1.6rem;
      font-weight: 700;
      color: #e2eaff;
      line-height: 1;
    }
    .kpi-unit {
      font-size: 0.85rem;
      color: #6a88bb;
      margin-top: 4px;
    }

    /* ── Badges ───────────────────────────────────────────────── */
    .badge {
      display: inline-block;
      padding: 3px 10px;
      border-radius: 10px;
      font-size: 0.78rem;
      font-weight: 700;
    }
    .badge-up      { background: rgba(34,197,94,0.15);  color: #4ade80; border: 1px solid #22c55e44; }
    .badge-down    { background: rgba(239,68,68,0.15);  color: #f87171; border: 1px solid #ef444444; }
    .badge-neutral { background: rgba(100,116,139,0.2); color: #94a3b8; border: 1px solid #475569; }

    /* ── Phase Table ──────────────────────────────────────────── */
    .section { margin-bottom: 36px; }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.875rem;
    }
    thead th {
      background: #0f1e3a;
      color: #6a88bb;
      font-size: 0.72rem;
      font-weight: 600;
      letter-spacing: 0.8px;
      text-transform: uppercase;
      padding: 10px 14px;
      text-align: left;
      border-bottom: 1px solid #1e3a6c;
    }
    tbody td {
      padding: 11px 14px;
      border-bottom: 1px solid #182d50;
      color: #c8d8f0;
    }
    tbody tr:last-child td { border-bottom: none; }
    tbody tr:hover { background: rgba(76,142,255,0.05); }
    .phase-badge {
      display: inline-block;
      padding: 2px 10px;
      background: rgba(76,142,255,0.12);
      border: 1px solid #4c8eff44;
      border-radius: 8px;
      font-size: 0.78rem;
      color: #6aabff;
      font-weight: 600;
    }

    /* ── Charts ───────────────────────────────────────────────── */
    .charts-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
      gap: 20px;
      margin-bottom: 36px;
    }
    .chart-wrap {
      background: #0f1e3a;
      border: 1px solid #1e3a6c;
      border-radius: 12px;
      padding: 16px;
    }
    .chart-title {
      font-size: 0.72rem;
      font-weight: 700;
      letter-spacing: 1px;
      text-transform: uppercase;
      color: #6a88bb;
      margin-bottom: 8px;
    }

    /* ── System Info ──────────────────────────────────────────── */
    .info-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
      gap: 12px;
    }
    .info-item {
      background: #0f1e3a;
      border: 1px solid #1e3a6c;
      border-radius: 10px;
      padding: 12px 16px;
    }
    .info-key {
      font-size: 0.68rem;
      font-weight: 700;
      letter-spacing: 0.8px;
      text-transform: uppercase;
      color: #6a88bb;
    }
    .info-val {
      margin-top: 4px;
      font-size: 0.9rem;
      color: #d0dcf8;
      font-weight: 600;
    }

    /* ── Footer ───────────────────────────────────────────────── */
    .report-footer {
      text-align: center;
      padding: 20px 0 0;
      font-size: 0.75rem;
      color: #3a5080;
      border-top: 1px solid #1e3a6c;
      margin-top: 32px;
    }

    @media print {
      body { background: #fff; color: #000; }
      .report-header { background: #0f2044 !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  </style>
</head>
<body>
<div class="page">

  <!-- ── Header ─────────────────────────────────────────────────────────── -->
  <div class="report-header">
    <div class="header-left">
      <h1>☀️ ${plantName}</h1>
      <div class="subtitle">${location}</div>
    </div>
    <div class="header-right">
      <div class="brand-badge">${brand}</div>
      <div class="report-date">📅 ${dateStr}</div>
    </div>
  </div>

  <div class="report-body">

    <!-- ── KPI Cards ─────────────────────────────────────────────────────── -->
    <div class="section-title">Energy Summary</div>
    <div class="kpi-grid">

      <div class="kpi-card">
        <div class="kpi-label">Daily Yield</div>
        <div class="kpi-value">${reading.dailyYieldKwh.toFixed(2)}</div>
        <div class="kpi-unit">kWh</div>
      </div>

      <div class="kpi-card">
        <div class="kpi-label">Performance Ratio</div>
        <div class="kpi-value">${prDisplay}</div>
        <div class="kpi-unit">PR</div>
      </div>

      <div class="kpi-card">
        <div class="kpi-label">Expected Yield</div>
        <div class="kpi-value">${metrics.expectedYieldKwh !== undefined ? metrics.expectedYieldKwh.toFixed(2) : '—'}</div>
        <div class="kpi-unit">kWh</div>
      </div>

      <div class="kpi-card">
        <div class="kpi-label">Variance</div>
        <div class="kpi-value">${metrics.variance !== null ? (metrics.variance >= 0 ? '+' : '') + metrics.variance.toFixed(2) : '—'}</div>
        <div class="kpi-unit">${varianceBadge(metrics.variancePct)}</div>
      </div>

    </div>

    <!-- ── Phase Readings Table ───────────────────────────────────────────── -->
    <div class="section">
      <div class="section-title">Phase Readings</div>
      <table>
        <thead>
          <tr>
            <th>Phase</th>
            <th>Voltage</th>
            <th>Current</th>
          </tr>
        </thead>
        <tbody>
          ${phaseRows}
        </tbody>
      </table>
    </div>

    <!-- ── SVG Charts ─────────────────────────────────────────────────────── -->
    <div class="section-title">Visual Analysis</div>
    <div class="charts-grid">
      ${voltageChart}
      ${currentChart}
    </div>

    <!-- ── System Info ────────────────────────────────────────────────────── -->
    <div class="section">
      <div class="section-title">System Information</div>
      <div class="info-grid">
        <div class="info-item">
          <div class="info-key">Brand</div>
          <div class="info-val">${brand}</div>
        </div>
        <div class="info-item">
          <div class="info-key">Location</div>
          <div class="info-val">${location}</div>
        </div>
        <div class="info-item">
          <div class="info-key">Capacity</div>
          <div class="info-val">${capacity}</div>
        </div>
        <div class="info-item">
          <div class="info-key">Inverter Temp</div>
          <div class="info-val">${reading.inverterTemp !== undefined ? reading.inverterTemp.toFixed(1) + ' °C' : '—'}</div>
        </div>
        <div class="info-item">
          <div class="info-key">AC Frequency</div>
          <div class="info-val">${reading.acFrequency !== undefined ? reading.acFrequency.toFixed(2) + ' Hz' : '—'}</div>
        </div>
        <div class="info-item">
          <div class="info-key">DC Input Power</div>
          <div class="info-val">${reading.dcInputPower !== undefined ? reading.dcInputPower.toFixed(2) + ' kW' : '—'}</div>
        </div>
        <div class="info-item">
          <div class="info-key">AC Output Power</div>
          <div class="info-val">${reading.acOutputPower !== undefined ? reading.acOutputPower.toFixed(2) + ' kW' : '—'}</div>
        </div>
        <div class="info-item">
          <div class="info-key">Avg Voltage</div>
          <div class="info-val">${metrics.avgVoltage.toFixed(1)} V</div>
        </div>
      </div>
    </div>

    <!-- ── Footer ─────────────────────────────────────────────────────────── -->
    <div class="report-footer">
      Generated by <strong>Solar BI</strong> &nbsp;|&nbsp; ${generatedAt}
    </div>

  </div><!-- /report-body -->
</div><!-- /page -->
</body>
</html>`;
}

module.exports = { generateReport, computeDerivedMetrics };
