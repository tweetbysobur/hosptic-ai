// Stage 10: the workspace states method, variables, sample and significance in the same words and
// numbers as the PDF. Fixtures are completed analyses from the synthetic benchmark dataset, one per
// method the backend supports.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { formatNumber, formatSampleSize, pValueText, intervalText, significance } from "../../lib/workspace/stats-format.js";
import { analysisToResponse, resultSummary, statsItems, variablesText } from "../../lib/workspace/live-mapping.js";

const fixtures = JSON.parse(readFileSync(new URL("../fixtures/benchmark-analyses.json", import.meta.url), "utf8"));
const require = createRequire(import.meta.url);
let backend = null;
try { backend = require("../../backend/src/services/report-renderer.js"); } catch { /* backend dependencies not installed */ }

test("the fixtures cover all eight methods", () => {
  assert.deepEqual(Object.keys(fixtures).sort(), ["CHI_SQUARE", "DESCRIPTIVE", "INDEPENDENT_T_TEST", "LINEAR_REGRESSION", "ONE_WAY_ANOVA", "PAIRED_T_TEST", "PEARSON_CORRELATION", "SPEARMAN_CORRELATION"]);
});

test("numbers and sample sizes match the PDF renderer exactly", { skip: !backend && "backend dependencies not installed" }, () => {
  const values = [0, 1, -1, 12345, 0.5, 0.138924, -0.149627, 3.079339, 123.456, 0.0000123, -0.00004, 49.2431, 1e-9, 0.9995, NaN, null, undefined, "text"];
  for (const v of values) assert.equal(formatNumber(v), backend.formatNumber(v), String(v));
  for (const [type, a] of Object.entries(fixtures)) assert.equal(formatSampleSize(a.results.sampleSize, a.results), backend.formatSampleSize(a.results.sampleSize, a.results), type);
  for (const s of [5, { a: 1, someThing: 2 }, "x", null]) assert.equal(formatSampleSize(s), backend.formatSampleSize(s), JSON.stringify(s));
});

test("p-values come from the backend's display string and never read as zero", () => {
  assert.equal(pValueText({ pValue: 0.000001, pValueDisplay: "<0.001" }), "p < 0.001");
  assert.equal(pValueText({ pValue: 0.27 }), "p = 0.27");
  assert.equal(pValueText({ pValue: 0.0004 }), "p < 0.001");
  assert.equal(pValueText({}), null);
});

test("significance follows the analysis's alpha and is never phrased as clinical importance", () => {
  const sig = significance({ pValue: 0.01, pValueDisplay: "0.01" }, 0.05);
  assert.equal(sig.label, "Statistically significant at the 5% level");
  assert.match(sig.note, /does not show that the finding matters clinically/);
  const not = significance({ pValue: 0.04 }, 0.01);
  assert.equal(not.label, "Not statistically significant at the 1% level");
  assert.match(not.note, /not the same as showing there is none/);
  assert.equal(significance({}, 0.05), null, "no p-value, no verdict");
});

test("confidence intervals read 'lower to upper' in PDF precision", () => {
  assert.equal(intervalText({ lower: -0.149627, upper: 0.535656 }), "-0.15 to 0.536");
  assert.equal(intervalText({ lower: null, upper: 1 }), null);
});

test("effect sizes are shown without a magnitude label the explanation could contradict", () => {
  for (const [type, a] of Object.entries(fixtures)) for (const item of statsItems(a)) assert.ok(!item.note || item.label === "R squared", `${type}: ${item.label} ${item.note}`);
});

test("every method gets a summary built only from its own results", () => {
  for (const [type, a] of Object.entries(fixtures)) {
    const r = analysisToResponse(a, { id: "d", name: "Synthetic maternity" });
    assert.equal(r.summary.method, a.methodology.name, type);
    assert.ok(r.summary.variables && !/undefined/.test(r.summary.variables), `${type}: ${r.summary.variables}`);
    assert.ok(r.summary.sample && !/undefined|NaN|n\/a/.test(r.summary.sample), `${type}: ${r.summary.sample}`);
    if (typeof a.results.pValue === "number") assert.ok(r.summary.verdict, `${type} has a verdict`);
    else assert.equal(r.summary.verdict, null, `${type} has no p-value, so no verdict`);
    for (const item of statsItems(a)) assert.ok(!/undefined|NaN|null/.test(`${item.label} ${item.value}`), `${type}: ${item.label} ${item.value}`);
    assert.deepEqual(r.limitations, a.limitations, `${type}: limitations shown as the backend wrote them`);
    assert.ok(!r.technical.limitations.some((l) => a.limitations.includes(l)), `${type}: limitations are not repeated in the technical details`);
  }
});

test("variables read in plain words for each design", () => {
  assert.equal(variablesText(fixtures.INDEPENDENT_T_TEST), "Length of Stay by Delivery Mode");
  assert.equal(variablesText(fixtures.PAIRED_T_TEST), "Systolic BP Post compared with Systolic BP Pre");
  assert.equal(variablesText(fixtures.LINEAR_REGRESSION), "Length of Stay predicted by Maternal Age");
  assert.equal(variablesText(fixtures.PEARSON_CORRELATION).includes(" and "), true);
});

test("the sample states exclusions once", () => {
  const a = { ...fixtures.INDEPENDENT_T_TEST, methodology: { ...fixtures.INDEPENDENT_T_TEST.methodology, excludedRows: 4 } };
  assert.match(resultSummary(a).sample, /^300 in total \(Caesarean: 96, Vaginal: 204\), 4 rows excluded for missing or invalid values$/);
  const d = { ...fixtures.DESCRIPTIVE, results: { ...fixtures.DESCRIPTIVE.results, sampleSize: { valid: 290, excludedMissingOrInvalid: 10 } }, methodology: { ...fixtures.DESCRIPTIVE.methodology, excludedRows: 10 } };
  assert.equal(resultSummary(d).sample, "290 valid values, 10 missing or invalid excluded");
});

test("the workspace and the PDF state the same sample, p-value, interval and effect size for every method", { skip: !backend && "backend dependencies not installed" }, () => {
  for (const [type, a] of Object.entries(fixtures)) {
    const rows = Object.fromEntries(backend.findingRows(a.results));
    const summary = resultSummary(a);
    assert.equal(summary.sample.split(", 0 rows")[0].startsWith(rows["Sample size"]), true, `${type}: ${summary.sample} vs ${rows["Sample size"]}`);
    if (rows["p-value"]) {
      const p = pValueText(a.results).replace(/^p = /, "").replace(/^p /, "");
      assert.ok(rows["p-value"].startsWith(p), `${type}: ${p} vs ${rows["p-value"]}`);
      assert.equal(/not statistically significant/.test(rows["p-value"]), !significance(a.results, 0.05).significant, `${type}: same verdict`);
    }
    const ciRow = Object.entries(rows).find(([k]) => /confidence interval/.test(k));
    if (ciRow) assert.equal(intervalText(a.results.confidenceInterval), ciRow[1], type);
    const effectRow = Object.entries(rows).find(([k]) => k.startsWith("Effect size"));
    const effectItem = statsItems(a).find((i) => i.label === a.results.effectSize?.name);
    if (effectRow && effectItem) assert.equal(effectItem.value, effectRow[1], type);
  }
});

test("the verdict, headline and highlight all use the analysis's own threshold", () => {
  const base = fixtures.ONE_WAY_ANOVA;
  const strict = { ...base, methodology: { ...base.methodology, alpha: 0.01 }, results: { ...base.results, pValue: 0.02, pValueDisplay: "0.02" } };
  const r = analysisToResponse(strict, null);
  assert.equal(r.summary.verdict.label, "Not statistically significant at the 1% level");
  assert.match(r.headline, /^No statistically significant difference/);
  assert.equal(r.evidence.find((e) => e.kind === "chart").chart.highlight, null, "no group is marked highest");
  const loose = { ...strict, methodology: { ...strict.methodology, alpha: 0.05 } };
  const l = analysisToResponse(loose, null);
  assert.equal(l.summary.verdict.label, "Statistically significant at the 5% level");
  assert.ok(l.evidence.find((e) => e.kind === "chart").chart.highlight);
  const none = { ...strict, methodology: { ...strict.methodology, alpha: undefined } };
  assert.equal(analysisToResponse(none, null).summary.verdict.label, "Statistically significant at the 5% level", "0.05 only when the backend sends no threshold");
});
