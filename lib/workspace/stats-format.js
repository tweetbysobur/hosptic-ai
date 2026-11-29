// Number and sample-size wording shared with the PDF report, so the workspace and the PDF show the
// same values the same way. formatNumber and formatSampleSize follow backend/src/services/
// report-renderer.js line for line; tests/workspace/stats-format.test.js checks them against it.
// Nothing here calculates a statistic. Every value comes from the backend's computed results.

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

/** 3 decimals (2 at 100 and above), thousands separators, small non-zero values in 2 significant figures. */
export function formatNumber(value) {
  if (value === null || value === undefined || value === "") return "n/a";
  if (typeof value !== "number") return String(value);
  if (!Number.isFinite(value)) return "n/a";
  if (Number.isInteger(value)) return value.toLocaleString("en-GB");
  const digits = Math.abs(value) >= 100 ? 2 : 3;
  const fixed = value.toFixed(digits);
  if (Number(fixed) === 0) return String(Number(value.toPrecision(2)));
  return Number(fixed).toLocaleString("en-GB", { minimumFractionDigits: 0, maximumFractionDigits: digits });
}

const humanise = (key) => { const w = String(key).replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase(); return w.charAt(0).toUpperCase() + w.slice(1); };

/** Sample size in words, as the PDF writes it. */
export function formatSampleSize(sampleSize, results = {}) {
  if (sampleSize === null || sampleSize === undefined) return "n/a";
  if (typeof sampleSize === "number") return `${formatNumber(sampleSize)} observations`;
  if (typeof sampleSize !== "object") return String(sampleSize);
  if (typeof sampleSize.valid === "number") {
    const parts = [`${formatNumber(sampleSize.valid)} valid values`];
    if (sampleSize.excludedMissingOrInvalid) parts.push(`${formatNumber(sampleSize.excludedMissingOrInvalid)} missing or invalid excluded`);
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
  const entries = Object.entries(sampleSize).filter(([, v]) => typeof v === "number");
  return entries.length ? entries.map(([k, v]) => `${humanise(k)}: ${formatNumber(v)}`).join(", ") : "n/a";
}

/** "p < 0.001" or "p = 0.27", from the backend's display string when it sent one. */
export function pValueText(results) {
  if (typeof results?.pValueDisplay === "string") return results.pValueDisplay.startsWith("<") ? `p < ${results.pValueDisplay.slice(1)}` : `p = ${results.pValueDisplay}`;
  if (isNum(results?.pValue)) return results.pValue < 0.001 ? "p < 0.001" : `p = ${formatNumber(results.pValue)}`;
  return null;
}

/** "-0.15 to 0.536", as in the PDF. */
export function intervalText(ci) {
  if (!ci || !isNum(ci.lower) || !isNum(ci.upper)) return null;
  return `${formatNumber(ci.lower)} to ${formatNumber(ci.upper)}`;
}

/**
 * Whether the test reached significance at the analysis's own alpha, in plain words. Only for
 * results that carry a p-value. A non-significant result is not presented as proof of no effect,
 * and a significant one is not presented as clinically important.
 */
export function significance(results, alpha = 0.05) {
  if (!isNum(results?.pValue)) return null;
  const a = isNum(alpha) ? alpha : 0.05;
  const level = `${Number((a * 100).toFixed(2))}%`;
  const p = pValueText(results);
  return results.pValue < a
    ? { significant: true, label: `Statistically significant at the ${level} level`, p, note: "Statistical significance does not show that the finding matters clinically." }
    : { significant: false, label: `Not statistically significant at the ${level} level`, p, note: "The data do not show a clear effect. That is not the same as showing there is none, especially in smaller samples." };
}
