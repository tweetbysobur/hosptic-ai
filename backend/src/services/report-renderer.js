// PDF report in Hosptic's brand. Every number printed here comes from the stored analysis result.
// Values are formatted for reading. They are never recalculated.
const PDFDocument = require("pdfkit");

const BRAND = Object.freeze({
  coral: "#FF6082",
  rose: "#D94365",
  ink: "#252A34",
  muted: "#5F6573",
  faint: "#858B98",
  blush: "#FFF0F3",
  border: "#EAE5E3",
  surface: "#FFFFFF",
});

const PAGE = { margin: 54, bottom: 70 };

/* ---------- value formatting ---------- */

const LABELS = {
  meanDifference: "Mean difference",
  pValue: "p-value",
  degreesOfFreedom: "Degrees of freedom",
  rSquared: "R squared",
  mode: "Mode",
  mean: "Mean",
  median: "Median",
  standardDeviation: "Standard deviation",
  variance: "Variance",
  min: "Minimum",
  max: "Maximum",
  q1: "Lower quartile (Q1)",
  q3: "Upper quartile (Q3)",
  iqr: "Interquartile range",
  skewness: "Skewness",
};

function humanise(key) {
  if (LABELS[key]) return LABELS[key];
  const words = String(key).replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Readable number. Integers keep every digit. Decimals show 3 places, or 2 at 100 and above. */
function formatNumber(value) {
  if (value === null || value === undefined || value === "") return "n/a";
  if (typeof value !== "number") return String(value);
  if (!Number.isFinite(value)) return "n/a";
  if (Number.isInteger(value)) return value.toLocaleString("en-GB");
  const digits = Math.abs(value) >= 100 ? 2 : 3;
  const fixed = value.toFixed(digits);
  // A non-zero value that rounds to zero is shown with significant figures instead of as 0.000.
  if (Number(fixed) === 0) return String(Number(value.toPrecision(2)));
  return Number(fixed).toLocaleString("en-GB", { minimumFractionDigits: 0, maximumFractionDigits: digits });
}

function formatPValue(results) {
  if (results.pValueDisplay) {
    const text = String(results.pValueDisplay);
    return text.startsWith("<") ? `< ${text.slice(1)}` : text;
  }
  return typeof results.pValue === "number" ? formatNumber(results.pValue) : "n/a";
}

/**
 * Sample size in words. The engine stores it as a number or as one of these objects:
 *   { valid, excludedMissingOrInvalid }   descriptive
 *   { groupA, groupB, total }             independent t-test, with group labels in results.groups
 *   { pairs }                              paired t-test, correlation, regression
 *   { total }                              chi-square
 *   { total, perGroup: [{ group, n }] }    ANOVA
 */
function formatSampleSize(sampleSize, results = {}) {
  if (sampleSize === null || sampleSize === undefined) return "n/a";
  if (typeof sampleSize === "number") return `${formatNumber(sampleSize)} observations`;
  if (typeof sampleSize !== "object") return String(sampleSize);

  const parts = [];
  if (typeof sampleSize.valid === "number") {
    parts.push(`${formatNumber(sampleSize.valid)} valid values`);
    if (sampleSize.excludedMissingOrInvalid) {
      parts.push(`${formatNumber(sampleSize.excludedMissingOrInvalid)} missing or invalid excluded`);
    }
    return parts.join(", ");
  }
  if (typeof sampleSize.groupA === "number" && typeof sampleSize.groupB === "number") {
    const groups = Array.isArray(results.groups) ? results.groups : [];
    const labelA = groups[0] && groups[0].group !== undefined ? groups[0].group : "Group A";
    const labelB = groups[1] && groups[1].group !== undefined ? groups[1].group : "Group B";
    const total = typeof sampleSize.total === "number" ? sampleSize.total : sampleSize.groupA + sampleSize.groupB;
    return `${formatNumber(total)} in total (${labelA}: ${formatNumber(sampleSize.groupA)}, ${labelB}: ${formatNumber(sampleSize.groupB)})`;
  }
  if (typeof sampleSize.pairs === "number") return `${formatNumber(sampleSize.pairs)} complete pairs`;
  if (typeof sampleSize.total === "number") {
    const base = `${formatNumber(sampleSize.total)} in total`;
    if (Array.isArray(sampleSize.perGroup) && sampleSize.perGroup.length) {
      return `${base} (${sampleSize.perGroup.map((g) => `${g.group}: ${formatNumber(g.n)}`).join(", ")})`;
    }
    return base;
  }
  // Unknown shape: list its numeric fields in words rather than printing the raw object.
  const entries = Object.entries(sampleSize).filter(([, v]) => typeof v === "number");
  return entries.length ? entries.map(([k, v]) => `${humanise(k)}: ${formatNumber(v)}`).join(", ") : "n/a";
}

/** Label and value rows for the key findings table. */
function findingRows(results = {}) {
  const rows = [];
  if (results.sampleSize !== undefined) rows.push(["Sample size", formatSampleSize(results.sampleSize, results)]);
  if (results.testStatistic && results.testStatistic.value !== undefined) {
    rows.push([`Test statistic (${results.testStatistic.name})`, formatNumber(results.testStatistic.value)]);
  }
  if (results.degreesOfFreedom !== undefined && results.degreesOfFreedom !== null) {
    const df = results.degreesOfFreedom;
    rows.push([
      "Degrees of freedom",
      typeof df === "object" ? `${formatNumber(df.between)} between groups, ${formatNumber(df.within)} within groups` : formatNumber(df),
    ]);
  }
  if (typeof results.pValue === "number") {
    const significant = results.pValue < 0.05;
    rows.push(["p-value", `${formatPValue(results)} (${significant ? "statistically significant" : "not statistically significant"} at 0.05)`]);
  }
  if (results.meanDifference !== undefined) rows.push(["Mean difference", formatNumber(results.meanDifference)]);
  if (results.confidenceInterval) {
    const ci = results.confidenceInterval;
    const level = typeof ci.level === "number" ? `${Math.round(ci.level * 100)}%` : "95%";
    rows.push([`${level} confidence interval`, `${formatNumber(ci.lower)} to ${formatNumber(ci.upper)}`]);
  }
  if (results.effectSize && results.effectSize.value !== undefined) {
    rows.push([`Effect size (${results.effectSize.name})`, formatNumber(results.effectSize.value)]);
  }
  if (results.rSquared !== undefined) rows.push(["R squared", formatNumber(results.rSquared)]);
  if (results.mode !== undefined && results.mode !== null) rows.push(["Most common value", formatNumber(results.mode)]);
  return rows;
}

/* ---------- drawing helpers ---------- */

function contentWidth(doc) {
  return doc.page.width - PAGE.margin * 2;
}

function ensureSpace(doc, height) {
  if (doc.y + height > doc.page.height - PAGE.bottom) doc.addPage();
}

function heading(doc, text) {
  ensureSpace(doc, 48);
  doc.moveDown(0.9);
  const y = doc.y;
  doc.rect(PAGE.margin, y + 2, 3, 13).fill(BRAND.coral);
  doc.fillColor(BRAND.rose).font("Helvetica-Bold").fontSize(12.5).text(text, PAGE.margin + 11, y, { width: contentWidth(doc) - 11 });
  doc.moveDown(0.45);
  doc.x = PAGE.margin;
  doc.fillColor(BRAND.ink).font("Helvetica").fontSize(10);
}

function paragraph(doc, text, options = {}) {
  doc.fillColor(options.color || BRAND.ink).font(options.font || "Helvetica").fontSize(options.size || 10);
  doc.text(text, PAGE.margin, doc.y, { width: contentWidth(doc), lineGap: 2.5 });
}

function bullets(doc, items) {
  if (!items || items.length === 0) return paragraph(doc, "None recorded.", { color: BRAND.muted });
  for (const item of items) {
    ensureSpace(doc, 18);
    const y = doc.y;
    doc.circle(PAGE.margin + 3, y + 5, 1.6).fill(BRAND.coral);
    doc.fillColor(BRAND.ink).font("Helvetica").fontSize(10).text(String(item), PAGE.margin + 12, y, { width: contentWidth(doc) - 12, lineGap: 2.5 });
    doc.moveDown(0.25);
  }
  doc.x = PAGE.margin;
}

/**
 * Simple table. columns: [{ label, width (fraction), align }]. Rows are arrays of strings.
 * The header row repeats after a page break.
 */
function table(doc, columns, rows, { header = true } = {}) {
  const width = contentWidth(doc);
  const widths = columns.map((c) => c.width * width);
  const padX = 7;
  const padY = 5;
  const rowHeight = (cells, font) => {
    doc.font(font).fontSize(9.5);
    return Math.max(...cells.map((cell, i) => doc.heightOfString(String(cell), { width: widths[i] - padX * 2 }))) + padY * 2;
  };
  const drawRow = (cells, { font = "Helvetica", fill = null, color = BRAND.ink, isHeader = false } = {}) => {
    const h = rowHeight(cells, font);
    if (doc.y + h > doc.page.height - PAGE.bottom) {
      doc.addPage();
      if (header && !isHeader) drawHeader();
    }
    const y = doc.y;
    if (fill) doc.rect(PAGE.margin, y, width, h).fill(fill);
    let x = PAGE.margin;
    cells.forEach((cell, i) => {
      doc.fillColor(color).font(font).fontSize(9.5).text(String(cell), x + padX, y + padY, {
        width: widths[i] - padX * 2,
        align: columns[i].align || "left",
      });
      x += widths[i];
    });
    doc.moveTo(PAGE.margin, y + h).lineTo(PAGE.margin + width, y + h).lineWidth(0.6).strokeColor(BRAND.border).stroke();
    doc.y = y + h;
  };
  const drawHeader = () => drawRow(columns.map((c) => c.label), { font: "Helvetica-Bold", fill: BRAND.blush, color: BRAND.rose, isHeader: true });
  ensureSpace(doc, 60);
  if (header) drawHeader();
  rows.forEach((r) => drawRow(r));
  doc.x = PAGE.margin;
  doc.moveDown(0.4);
}

function keyValueTable(doc, rows) {
  table(doc, [{ label: "Measure", width: 0.38 }, { label: "Value", width: 0.62 }], rows, { header: false });
}

/* ---------- section content ---------- */

function groupTable(doc, groups) {
  table(
    doc,
    [
      { label: "Group", width: 0.28 },
      { label: "n", width: 0.12, align: "right" },
      { label: "Mean", width: 0.15, align: "right" },
      { label: "Median", width: 0.15, align: "right" },
      { label: "SD", width: 0.15, align: "right" },
      { label: "IQR", width: 0.15, align: "right" },
    ],
    groups.map((g) => [String(g.group), formatNumber(g.sampleSize), formatNumber(g.mean), formatNumber(g.median), formatNumber(g.standardDeviation), formatNumber(g.iqr)])
  );
}

function contingencyTable(doc, ct) {
  const n = ct.columns.length + 2;
  const first = 0.3;
  const rest = (1 - first) / (n - 1);
  const totals = ct.observed.map((row) => row.reduce((a, b) => a + b, 0));
  table(
    doc,
    [{ label: "", width: first }, ...ct.columns.map((c) => ({ label: String(c), width: rest, align: "right" })), { label: "Total", width: rest, align: "right" }],
    ct.rows.map((r, i) => [String(r), ...ct.observed[i].map(formatNumber), formatNumber(totals[i])])
  );
}

function coefficientTable(doc, coefficients) {
  const rows = [];
  if (coefficients.intercept) {
    rows.push(["Intercept", formatNumber(coefficients.intercept.estimate), formatNumber(coefficients.intercept.standardError), "", ""]);
  }
  if (coefficients.slope) {
    const s = coefficients.slope;
    const ci = s.confidenceInterval ? `${formatNumber(s.confidenceInterval.lower)} to ${formatNumber(s.confidenceInterval.upper)}` : "";
    rows.push(["Slope", formatNumber(s.estimate), formatNumber(s.standardError), s.pValue < 0.0001 ? "< 0.0001" : formatNumber(s.pValue), ci]);
  }
  table(
    doc,
    [
      { label: "Term", width: 0.18 },
      { label: "Estimate", width: 0.18, align: "right" },
      { label: "Std. error", width: 0.18, align: "right" },
      { label: "p-value", width: 0.16, align: "right" },
      { label: "95% CI", width: 0.3, align: "right" },
    ],
    rows
  );
}

function summaryTable(doc, summary) {
  const order = ["mean", "median", "standardDeviation", "min", "max", "q1", "q3", "iqr", "skewness"];
  keyValueTable(doc, order.filter((k) => summary[k] !== undefined).map((k) => [humanise(k), formatNumber(summary[k])]));
}

function frequencyTableRows(doc, frequencies) {
  table(
    doc,
    [{ label: "Value", width: 0.5 }, { label: "Count", width: 0.25, align: "right" }, { label: "Percent", width: 0.25, align: "right" }],
    frequencies.slice(0, 30).map((f) => [String(f.label), formatNumber(f.count), `${formatNumber(f.percent)}%`])
  );
  if (frequencies.length > 30) paragraph(doc, `${frequencies.length - 30} more values are listed in the application.`, { color: BRAND.muted, size: 9 });
}

function drawVisualisation(doc, viz) {
  if (!viz) return paragraph(doc, "No chart data was stored for this analysis.", { color: BRAND.muted });
  const bars = [];
  let caption = "";
  if (viz.type === "histogram" && viz.bins) {
    viz.bins.forEach((b) => bars.push({ label: `${formatNumber(b.start)} to ${formatNumber(b.end)}`, value: b.count }));
    caption = `Distribution of ${viz.variable} (count per range)`;
  } else if (viz.type === "bar" && viz.categories) {
    viz.categories.slice(0, 15).forEach((c) => bars.push({ label: String(c.label), value: c.count }));
    caption = `Count of each value of ${viz.variable}`;
  } else if (viz.type === "groupSummary" && viz.groups) {
    viz.groups.forEach((g) => bars.push({ label: String(g.group), value: g.mean }));
    caption = `Mean ${viz.variable} by group`;
  } else if (viz.type === "scatter") {
    const count = Array.isArray(viz.points) ? viz.points.length : 0;
    return paragraph(doc, `The scatter plot of ${viz.y} against ${viz.x} (${formatNumber(count)} points) is available in the application.`, { color: BRAND.muted });
  } else {
    return paragraph(doc, "This chart type is available in the application.", { color: BRAND.muted });
  }
  if (bars.length === 0) return paragraph(doc, "No data to display.", { color: BRAND.muted });

  paragraph(doc, caption, { color: BRAND.muted, size: 9 });
  doc.moveDown(0.4);
  const width = contentWidth(doc);
  const labelWidth = 140;
  const valueWidth = 60;
  const barMax = width - labelWidth - valueWidth - 12;
  const max = Math.max(...bars.map((b) => Math.abs(Number(b.value) || 0)), 1);
  for (const bar of bars) {
    ensureSpace(doc, 18);
    const y = doc.y;
    const w = (Math.abs(Number(bar.value) || 0) / max) * barMax;
    doc.fillColor(BRAND.ink).font("Helvetica").fontSize(8.5).text(bar.label, PAGE.margin, y + 1, { width: labelWidth - 8, lineBreak: false, ellipsis: true });
    doc.rect(PAGE.margin + labelWidth, y + 1, barMax, 9).fill(BRAND.blush);
    doc.rect(PAGE.margin + labelWidth, y + 1, Math.max(w, 1.5), 9).fill(BRAND.coral);
    doc.fillColor(BRAND.ink).fontSize(8.5).text(formatNumber(bar.value), PAGE.margin + labelWidth + barMax + 8, y + 1, { width: valueWidth, lineBreak: false });
    doc.y = y + 15;
  }
  doc.x = PAGE.margin;
}

function formatDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const date = d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
  return `${date}, ${time} UTC`;
}

/* ---------- document ---------- */

function renderReportPdf(data) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margins: { top: PAGE.margin, bottom: 40, left: PAGE.margin, right: PAGE.margin },
      bufferPages: true,
      info: { Title: data.title, Author: data.organization.name, Creator: "Hosptic", Producer: "Hosptic" },
    });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const width = contentWidth(doc);
    const results = data.analysis.results || {};
    const m = data.analysis.methodology || {};

    // Masthead: a coral rule, the wordmark and the organisation.
    doc.rect(0, 0, doc.page.width, 6).fill(BRAND.coral);
    doc.fillColor(BRAND.rose).font("Helvetica-Bold").fontSize(20).text("Hosptic", PAGE.margin, 34);
    doc.fillColor(BRAND.muted).font("Helvetica").fontSize(9).text("Statistical analysis report", PAGE.margin, 40, { width, align: "right" });
    doc.fillColor(BRAND.ink).font("Helvetica-Bold").fontSize(9.5).text(data.organization.name, PAGE.margin, 53, { width, align: "right" });
    doc.moveTo(PAGE.margin, 74).lineTo(PAGE.margin + width, 74).lineWidth(0.8).strokeColor(BRAND.border).stroke();

    doc.y = 92;
    doc.fillColor(BRAND.ink).font("Helvetica-Bold").fontSize(18).text(data.title, PAGE.margin, doc.y, { width, lineGap: 2 });
    doc.moveDown(0.3);
    doc.fillColor(BRAND.muted).font("Helvetica").fontSize(9).text(`Generated ${formatDate(data.generatedAt)} by ${data.generatedBy}`, { width });
    doc.moveDown(1);

    // Summary panel.
    const summary = [
      ["Question", data.analysis.question],
      ["Method", m.name || "n/a"],
      ["Dataset", `${data.dataset.name} (${formatNumber(data.dataset.rowCount)} rows, ${formatNumber(data.dataset.columnCount)} columns)`],
    ];
    if (typeof results.pValue === "number") {
      summary.push(["Result", `p ${formatPValue(results).startsWith("<") ? "" : "= "}${formatPValue(results)}, ${results.pValue < 0.05 ? "statistically significant" : "not statistically significant"} at the 0.05 level`]);
    }
    const panelTop = doc.y;
    doc.font("Helvetica").fontSize(10);
    const labelW = 70;
    const panelHeight = summary.reduce((h, [, v]) => h + doc.heightOfString(String(v), { width: width - labelW - 32 }) + 7, 18);
    doc.roundedRect(PAGE.margin, panelTop, width, panelHeight, 6).fill(BRAND.blush);
    doc.rect(PAGE.margin, panelTop, 3, panelHeight).fill(BRAND.coral);
    let y = panelTop + 10;
    for (const [label, value] of summary) {
      doc.fillColor(BRAND.rose).font("Helvetica-Bold").fontSize(9).text(label.toUpperCase(), PAGE.margin + 16, y + 1, { width: labelW });
      doc.fillColor(BRAND.ink).font("Helvetica").fontSize(10).text(String(value), PAGE.margin + 16 + labelW, y, { width: width - labelW - 32 });
      y = doc.y + 7;
    }
    doc.y = panelTop + panelHeight;
    doc.x = PAGE.margin;

    heading(doc, "Key findings");
    const rows = findingRows(results);
    if (rows.length) keyValueTable(doc, rows);
    else paragraph(doc, "No summary measures were stored for this analysis.", { color: BRAND.muted });

    if (Array.isArray(results.groups) && results.groups.length) {
      heading(doc, "Group summaries");
      groupTable(doc, results.groups);
    }
    if (results.contingencyTable && Array.isArray(results.contingencyTable.rows)) {
      heading(doc, "Observed counts");
      contingencyTable(doc, results.contingencyTable);
    }
    if (results.coefficients) {
      heading(doc, "Regression coefficients");
      coefficientTable(doc, results.coefficients);
    }
    if (results.summary) {
      heading(doc, "Summary statistics");
      summaryTable(doc, results.summary);
    }
    if (Array.isArray(results.frequencies) && results.frequencies.length) {
      heading(doc, "Frequencies");
      frequencyTableRows(doc, results.frequencies);
    }

    heading(doc, "Chart");
    drawVisualisation(doc, data.analysis.visualizationData);

    heading(doc, "Interpretation");
    paragraph(
      doc,
      data.analysis.interpretation || "No written explanation is available for this analysis. Read the statistics above directly.",
      data.analysis.interpretation ? {} : { color: BRAND.muted }
    );

    heading(doc, "Methodology");
    const methodRows = [
      ["Method", m.name || "n/a"],
      ["Significance level", formatNumber(m.alpha)],
      ["Missing data", m.missingDataHandling || "n/a"],
      ["Rows excluded", formatNumber(m.excludedRows)],
    ];
    if (m.variables) {
      for (const [role, name] of Object.entries(m.variables)) {
        if (name) methodRows.push([`Variable: ${humanise(role)}`, String(name)]);
      }
    }
    keyValueTable(doc, methodRows);

    heading(doc, "Assumptions");
    bullets(doc, data.analysis.assumptions);

    heading(doc, "Limitations");
    bullets(doc, data.analysis.limitations);

    if (m.aiDisclosure && m.aiDisclosure.note) {
      heading(doc, "How this report was produced");
      paragraph(doc, `${m.aiDisclosure.note} ${m.aiDisclosure.dataSent ? `Data sent to the AI service: ${m.aiDisclosure.dataSent}` : ""}`.trim(), { color: BRAND.muted, size: 9 });
    }

    // Footer on every page.
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i += 1) {
      doc.switchToPage(i);
      // Writing inside the bottom margin would make PDFKit start a new page.
      doc.page.margins.bottom = 0;
      const footerY = doc.page.height - 40;
      doc.moveTo(PAGE.margin, footerY - 8).lineTo(PAGE.margin + width, footerY - 8).lineWidth(0.6).strokeColor(BRAND.border).stroke();
      doc.fillColor(BRAND.faint).font("Helvetica").fontSize(8);
      doc.text(`Hosptic · ${data.organization.name} · Confidential`, PAGE.margin, footerY, { width: width / 2, lineBreak: false });
      doc.text(`Page ${i + 1} of ${range.count}`, PAGE.margin + width / 2, footerY, { width: width / 2, align: "right", lineBreak: false });
    }
    doc.end();
  });
}

module.exports = { renderReportPdf, formatSampleSize, formatNumber, findingRows, BRAND };
