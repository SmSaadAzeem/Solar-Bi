'use strict';

const PDFDocument = require('pdfkit');
const fs          = require('fs');
const path        = require('path');
const { computeDerivedMetrics } = require('./reportEngine');

// ─────────────────────────────────────────────────────────────────────────────
// PDF GENERATOR — pdfkit A4, Helvetica only (built-in, no external fonts)
// ─────────────────────────────────────────────────────────────────────────────

const NAVY   = '#0f2044';
const BLUE   = '#4c8eff';
const GRAY   = '#6a88bb';
const WHITE  = '#ffffff';
const LIGHT  = '#c8d8f0';
const AMBER  = '#ffb347';
const GREEN  = '#4ade80';
const RED    = '#f87171';

/**
 * Draw a horizontal rule.
 */
function hRule(doc, y, color = '#1e3a7c') {
  doc.save()
     .strokeColor(color)
     .lineWidth(0.5)
     .moveTo(50, y)
     .lineTo(doc.page.width - 50, y)
     .stroke()
     .restore();
}

/**
 * Draw a section heading with a coloured accent bar.
 */
function sectionHeading(doc, text, y) {
  doc.save()
     .rect(50, y, 3, 14)
     .fill(BLUE);
  doc.font('Helvetica-Bold')
     .fontSize(9)
     .fillColor(GRAY)
     .text(text.toUpperCase(), 58, y + 1, { characterSpacing: 1.2 });
  doc.restore();
  return y + 20;
}

/**
 * Draw a two-column key/value row inside a table-like section.
 */
function tableRow(doc, key, value, x, y, shaded) {
  const rowH = 20;
  const colW = (doc.page.width - 100) / 2;

  if (shaded) {
    doc.save().rect(50, y, doc.page.width - 100, rowH).fill('#0d1a30').restore();
  }

  doc.font('Helvetica').fontSize(9).fillColor(GRAY)
     .text(key, x + 8, y + 5, { width: colW - 16 });
  doc.font('Helvetica-Bold').fontSize(9).fillColor(LIGHT)
     .text(String(value), x + colW + 8, y + 5, { width: colW - 16 });

  return y + rowH;
}

/**
 * Draw a simple bar chart using pdfkit rect primitives.
 * @param {PDFDocument} doc
 * @param {string[]} labels
 * @param {number[]} values
 * @param {string}   color
 * @param {string}   unit
 * @param {number}   x,y  — top-left corner
 * @param {number}   w,h  — chart dimensions
 */
function drawBarChart(doc, labels, values, color, unit, x, y, w, h) {
  if (!values || values.length === 0) return;

  const maxVal = Math.max(...values, 0.001);
  const barW   = Math.floor((w * 0.7) / values.length);
  const gap    = Math.floor((w * 0.3) / (values.length + 1));

  // Axes
  doc.save()
     .strokeColor('#1e3a7c')
     .lineWidth(0.8)
     .moveTo(x, y).lineTo(x, y + h)        // Y-axis
     .moveTo(x, y + h).lineTo(x + w, y + h) // X-axis
     .stroke();

  // Gridlines (4 lines)
  for (let g = 1; g <= 4; g++) {
    const gy = y + (h / 4) * (4 - g);
    const gv = (maxVal / 4) * g;
    doc.save()
       .strokeColor('#1e3a6c').lineWidth(0.3).dash(3, { space: 3 })
       .moveTo(x + 1, gy).lineTo(x + w, gy).stroke().undash().restore();
    doc.font('Helvetica').fontSize(7).fillColor(GRAY)
       .text(gv.toFixed(1), x - 30, gy - 4, { width: 28, align: 'right' });
  }

  // Y-axis unit label
  doc.save()
     .font('Helvetica').fontSize(7).fillColor(GRAY)
     .text(unit, x - 36, y + h / 2 - 4, { width: 32, align: 'right' })
     .restore();

  // Bars
  values.forEach((v, i) => {
    const barH   = h * (v / maxVal);
    const bx     = x + gap + i * (barW + gap);
    const by     = y + h - barH;

    doc.save().rect(bx, by, barW, barH).fill(color).restore();

    // Value label above bar
    doc.font('Helvetica-Bold').fontSize(7).fillColor(WHITE)
       .text(v.toFixed(1), bx, by - 11, { width: barW, align: 'center' });

    // X-axis label
    doc.font('Helvetica').fontSize(7).fillColor(GRAY)
       .text(labels[i] || `L${i + 1}`, bx, y + h + 4, { width: barW, align: 'center' });
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// generatePdf  — main export
// ─────────────────────────────────────────────────────────────────────────────
/**
 * Generate a PDF report and write it to disk.
 * @param {object} reading    — CanonicalDayReading
 * @param {object} plant      — plant DB row
 * @param {string} outputPath — absolute file path to write the PDF
 * @returns {Promise<void>}
 */
function generatePdf(reading, plant, outputPath) {
  return new Promise((resolve, reject) => {
    // Ensure output directory exists
    const dir = path.dirname(outputPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    const doc = new PDFDocument({
      size:    'A4',
      margins: { top: 50, bottom: 50, left: 50, right: 50 },
      info: {
        Title:   `Solar Plant Report — ${plant.name}`,
        Author:  'Solar BI',
        Subject: `Daily performance report`,
      },
    });

    const stream = fs.createWriteStream(outputPath);
    doc.pipe(stream);
    stream.on('error', reject);
    stream.on('finish', resolve);

    const metrics   = computeDerivedMetrics(reading, plant);
    const dateStr   = reading.timestamp instanceof Date
      ? reading.timestamp.toISOString().slice(0, 10)
      : String(reading.timestamp).slice(0, 10);
    const pageW     = doc.page.width;
    const contentW  = pageW - 100;

    // ── Dark background ─────────────────────────────────────────────────────
    doc.rect(0, 0, pageW, doc.page.height).fill('#0b1120');

    // ── Header banner ────────────────────────────────────────────────────────
    doc.rect(0, 0, pageW, 90).fill(NAVY);

    // Title
    doc.font('Helvetica-Bold').fontSize(20).fillColor(WHITE)
       .text('SOLAR PLANT DAILY REPORT', 50, 22, { width: contentW });

    // Subtitle
    doc.font('Helvetica').fontSize(11).fillColor(GRAY)
       .text(`${plant.name || 'Unknown Plant'}   |   ${dateStr}`, 50, 50, { width: contentW });

    // Brand badge (right-aligned)
    const brand = (plant.brand || 'Unknown').toUpperCase();
    doc.font('Helvetica-Bold').fontSize(8).fillColor(BLUE)
       .text(brand, 50, 56, { width: contentW, align: 'right' });

    hRule(doc, 90, '#1e3a7c');

    let y = 110;

    // ── Energy Summary ────────────────────────────────────────────────────────
    y = sectionHeading(doc, 'Energy Summary', y);

    const summaryRows = [
      ['Daily Yield',       `${reading.dailyYieldKwh.toFixed(3)} kWh`],
      ['Expected Yield',    metrics.expectedYieldKwh !== undefined ? `${metrics.expectedYieldKwh.toFixed(3)} kWh` : 'N/A'],
      ['Variance',          metrics.variance !== null
                              ? `${metrics.variance >= 0 ? '+' : ''}${metrics.variance.toFixed(3)} kWh`
                              : 'N/A'],
      ['Variance %',        metrics.variancePct !== null ? `${metrics.variancePct.toFixed(1)}%` : 'N/A'],
      ['Performance Ratio', metrics.prRatioComputed !== undefined ? `${(metrics.prRatioComputed * 100).toFixed(1)}%` : 'N/A'],
    ];

    summaryRows.forEach(([k, v], i) => {
      y = tableRow(doc, k, v, 50, y, i % 2 === 0);
    });

    hRule(doc, y + 6);
    y += 20;

    // ── Phase Readings ────────────────────────────────────────────────────────
    y = sectionHeading(doc, 'Phase Readings', y);

    // Table header
    doc.save().rect(50, y, contentW, 18).fill('#0f1e3a').restore();
    const colW3 = contentW / 3;
    ['Phase', 'Voltage', 'Current'].forEach((h, ci) => {
      doc.font('Helvetica-Bold').fontSize(8).fillColor(GRAY)
         .text(h, 50 + ci * colW3 + 8, y + 5, { width: colW3 - 16 });
    });
    y += 18;

    const maxPhases = Math.max(reading.phaseVoltages.length, reading.phaseCurrents.length);
    for (let i = 0; i < maxPhases; i++) {
      const shaded = i % 2 === 1;
      if (shaded) doc.save().rect(50, y, contentW, 20).fill('#0d1a30').restore();

      const vStr = reading.phaseVoltages[i] !== undefined ? `${reading.phaseVoltages[i].toFixed(2)} V` : '—';
      const cStr = reading.phaseCurrents[i] !== undefined ? `${reading.phaseCurrents[i].toFixed(2)} A` : '—';

      doc.font('Helvetica-Bold').fontSize(8).fillColor(BLUE)
         .text(`Phase ${i + 1}`, 50 + 8, y + 6, { width: colW3 - 16 });
      doc.font('Helvetica').fontSize(8).fillColor(LIGHT)
         .text(vStr, 50 + colW3 + 8, y + 6, { width: colW3 - 16 });
      doc.font('Helvetica').fontSize(8).fillColor(AMBER)
         .text(cStr, 50 + colW3 * 2 + 8, y + 6, { width: colW3 - 16 });

      y += 20;
    }

    hRule(doc, y + 6);
    y += 20;

    // ── System Information ────────────────────────────────────────────────────
    y = sectionHeading(doc, 'System Information', y);

    const infoRows = [
      ['Brand',         plant.brand    || '—'],
      ['Location',      plant.location || '—'],
      ['Capacity',      plant.capacityKwp != null ? `${plant.capacityKwp} kWp` : '—'],
      ['Inverter Temp', reading.inverterTemp  !== undefined ? `${reading.inverterTemp.toFixed(1)} °C` : '—'],
      ['AC Frequency',  reading.acFrequency   !== undefined ? `${reading.acFrequency.toFixed(2)} Hz`  : '—'],
      ['DC Input Power',reading.dcInputPower   !== undefined ? `${reading.dcInputPower.toFixed(3)} kW` : '—'],
      ['AC Output Power',reading.acOutputPower !== undefined ? `${reading.acOutputPower.toFixed(3)} kW` : '—'],
      ['Avg Voltage',   `${metrics.avgVoltage.toFixed(2)} V`],
      ['Avg Current',   `${metrics.avgCurrent.toFixed(2)} A`],
    ];

    infoRows.forEach(([k, v], i) => {
      y = tableRow(doc, k, v, 50, y, i % 2 === 0);
    });

    hRule(doc, y + 6);
    y += 24;

    // ── Bar Chart — Phase Voltages ────────────────────────────────────────────
    if (reading.phaseVoltages.length > 0 && y < 650) {
      y = sectionHeading(doc, 'Phase Voltages (V)', y);
      const chartH = 90;
      const labels = reading.phaseVoltages.map((_, i) => `Phase ${i + 1}`);
      drawBarChart(doc, labels, reading.phaseVoltages, BLUE, 'V', 85, y, contentW - 40, chartH);
      y += chartH + 30;
    }

    // ── Bar Chart — Phase Currents ────────────────────────────────────────────
    if (reading.phaseCurrents.length > 0 && y < 680) {
      y = sectionHeading(doc, 'Phase Currents (A)', y);
      const chartH = 80;
      const labels = reading.phaseCurrents.map((_, i) => `Phase ${i + 1}`);
      drawBarChart(doc, labels, reading.phaseCurrents, AMBER, 'A', 85, y, contentW - 40, chartH);
      y += chartH + 20;
    }

    // ── Footer ────────────────────────────────────────────────────────────────
    const footerY = doc.page.height - 40;
    hRule(doc, footerY - 8, '#1e3a6c');
    doc.font('Helvetica').fontSize(8).fillColor(GRAY)
       .text(
         `Generated by Solar BI  |  ${new Date().toUTCString()}`,
         50, footerY,
         { width: contentW, align: 'center' }
       );

    doc.end();
  });
}

module.exports = { generatePdf };
