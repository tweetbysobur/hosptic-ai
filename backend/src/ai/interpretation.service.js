const { getZaiClient } = require("./zai.client");
const { interpretationSchema } = require("./schemas");
const { buildInterpretationMessages } = require("./prompt-builder");

// Values an explanation may use without them appearing in the results.
const ALLOWED_NUMBERS = [0, 0.05, 0.95, 0.001, 0.0001, 0.01, 1, 2, 3, 5, 10, 25, 50, 75, 95, 100];

// At most this many model calls per explanation: the first draft and one corrected draft.
const MAX_ATTEMPTS = 2;

function collectNumbers(value, out = []) {
  if (typeof value === "number" && Number.isFinite(value)) out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => collectNumbers(v, out));
  else if (value && typeof value === "object") Object.values(value).forEach((v) => collectNumbers(v, out));
  return out;
}

function collectStrings(value, out = []) {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => collectStrings(v, out));
  else if (value && typeof value === "object") Object.values(value).forEach((v) => collectStrings(v, out));
  return out;
}

/**
 * Numbers as a reader sees them in text.
 * - "3-5" is a range of two positive numbers, not 3 and -5. A minus counts only when it is not
 *   joined to a word or a digit before it.
 * - "1,234" is one thousand two hundred and thirty-four.
 * - Digits glued to letters ("Q1", "Ward3", "HbA1c") are part of a name, not a statistic.
 * - "12%" is marked as a percentage.
 */
function extractNumbers(text) {
  const out = [];
  const pattern = /(-?)(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(\s?%)?/g;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    const before = text[match.index - 1] || "";
    const after = text[match.index + match[0].length] || "";
    if (/[A-Za-z_]/.test(before) || /[A-Za-z_]/.test(after)) continue;
    const signed = match[1] === "-" && !/[\w.)]/.test(before);
    const integer = match[2].replace(/,/g, "");
    const fraction = match[3] || "";
    const value = Number(`${signed ? "-" : ""}${integer}${fraction}`);
    out.push({ value, decimals: fraction ? fraction.length - 1 : 0, percent: Boolean(match[4]), raw: match[0].trim() });
  }
  return out;
}

const roundTo = (value, decimals) => Number(value.toFixed(Math.min(decimals, 12)));

/** True when the written number is the reference value, correctly rounded or within a small tolerance. */
function matchesValue(written, reference) {
  if (Math.abs(reference - written.value) <= Math.max(0.0051, Math.abs(reference) * 0.01)) return true;
  // "about 3.4" for 3.37 is a correct rounding to the precision the writer chose.
  return roundTo(reference, written.decimals) === written.value;
}

function isAllowed(written, allowed) {
  for (const reference of allowed) {
    if (matchesValue(written, reference)) return true;
    // A proportion between 0 and 1 may be written as a percentage: 0.231 as 23.1%.
    if (written.percent && reference >= 0 && reference <= 1 && matchesValue(written, reference * 100)) return true;
  }
  return false;
}

/** The clause before a phrase, cut at the last clause boundary. Used to see if the phrase is negated. */
function clauseBefore(text, index) {
  const window = text.slice(Math.max(0, index - 80), index);
  const parts = window.split(/[.;:!?,]|\b(?:but|however|although|though|whereas|yet|while)\b/i);
  return parts[parts.length - 1];
}

const NEGATION = /\b(?:not|no|never|neither|nor|without|cannot|lack(?:s|ing)?)\b|n't\b/i;

// "A causal link cannot be established", "causation should not be inferred": negation after the term.
const NEGATED_AFTER = /^[^.;:!?,]{0,40}?\b(?:cannot|can ?not|could not|can't|is not|isn't|are not|aren't|was not|wasn't|were not|has not|hasn't|have not|should not|must not|does not|doesn't|do not)\s+(?:be\s+|been\s+)?(?:established|inferred|determined|concluded|shown|proven|proved|implied|demonstrated|assumed|claimed|confirmed|drawn|made)\b/i;

function isNegated(text, index, length = 0) {
  if (NEGATION.test(clauseBefore(text, index))) return true;
  return length > 0 && NEGATED_AFTER.test(text.slice(index + length));
}

/** Every affirmative (not negated) occurrence of a pattern. */
function affirmativeMatches(text, pattern) {
  const found = [];
  const re = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
  let match;
  while ((match = re.exec(text)) !== null) {
    if (!isNegated(text, match.index, match[0].length)) found.push(match[0]);
  }
  return found;
}

function negatedMatches(text, pattern) {
  const found = [];
  const re = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
  let match;
  while ((match = re.exec(text)) !== null) {
    if (isNegated(text, match.index)) found.push(match[0]);
  }
  return found;
}

const SIGNIFICANT = /statistically significant/i;
// Words that state cause. Negated uses ("does not prove causation", "association, not causation") are allowed.
const CAUSAL = /\b(?:causes?|caused|causing|causal(?:ly)?|causation|proves?|proved|proven)\b/i;
// Prescriptive clinical advice. The statistics cannot support it.
const CLINICAL_ADVICE = /\b(?:should|must|recommend(?:s|ed)?|advise[ds]?)\b[^.]{0,60}\b(?:treat(?:ed|ment)?|prescrib\w*|administer\w*|dos(?:e|ing)|discharg\w*|operat(?:e|ion)|surgery|medicat\w*|therap\w*)\b/i;

/**
 * Checks an explanation against the computed results. Returns { ok, reason, code, detail }.
 * 1. Every number must come from the results, the question or the labels, or a few common values.
 *    Correct rounding and percentage forms of proportions are accepted. Derived numbers are not.
 * 2. "Statistically significant" must agree with the p-value at alpha 0.05, negations included.
 * 3. No affirmative causal claim.
 * 4. No prescriptive clinical advice.
 */
function validateInterpretation(text, analysis, context = {}) {
  const allowed = [...collectNumbers(analysis.results), ...ALLOWED_NUMBERS];
  // Numbers that are part of names the reader already sees: the question, variable names and group labels.
  const named = [context.question || "", ...collectStrings(analysis.methodology && analysis.methodology.variables), ...collectStrings(analysis.results)]
    .flatMap(extractNumbers)
    .map((n) => n.value);
  allowed.push(...named);

  const unknown = extractNumbers(text).filter((n) => !isAllowed(n, allowed));
  if (unknown.length > 0) {
    const shown = [...new Set(unknown.map((n) => n.raw))].slice(0, 3);
    return {
      ok: false,
      code: "UNSUPPORTED_NUMBER",
      reason: "The interpretation introduced numbers that are not in the results",
      detail: shown,
    };
  }

  const pValue = analysis.results && analysis.results.pValue;
  if (typeof pValue === "number") {
    const affirmed = affirmativeMatches(text, SIGNIFICANT).length > 0;
    const denied = negatedMatches(text, SIGNIFICANT).length > 0;
    if (pValue < 0.05 && denied) return { ok: false, code: "SIGNIFICANCE", reason: "Significance claim contradicts the p-value" };
    if (pValue >= 0.05 && affirmed) return { ok: false, code: "SIGNIFICANCE", reason: "Significance claim contradicts the p-value" };
  }

  const causal = affirmativeMatches(text, CAUSAL);
  if (causal.length > 0) {
    return { ok: false, code: "CAUSATION", reason: "The interpretation claims causation", detail: causal.slice(0, 2) };
  }

  if (CLINICAL_ADVICE.test(text)) {
    return { ok: false, code: "CLINICAL_ADVICE", reason: "The interpretation gives clinical advice the statistics cannot support" };
  }
  return { ok: true };
}

/** Feedback for the corrected draft. It names the problem, never new numbers to use. */
function correctionFor(check) {
  switch (check.code) {
    case "UNSUPPORTED_NUMBER":
      return `Your previous answer was rejected because it used numbers that are not in the results (${check.detail.join(", ")}). Do not calculate, combine or convert values. Quote only numbers from results, rounded if you wish.`;
    case "SIGNIFICANCE":
      return "Your previous answer was rejected because its statement about statistical significance contradicts the p-value. Significant means pValue below 0.05.";
    case "CAUSATION":
      return "Your previous answer was rejected because it stated a cause. Describe association only. You may say the data cannot show cause.";
    case "CLINICAL_ADVICE":
      return "Your previous answer was rejected because it gave clinical advice. Describe what the data shows. Do not recommend treatment or care decisions.";
    default:
      return "Your previous answer was rejected because it did not match the required JSON structure. Reply with JSON only.";
  }
}

/**
 * Returns { text, reason, attempts }. text is null when no draft passed every check.
 * A failed explanation never discards the computed results. The caller records the reason.
 */
async function interpretResults({ question, analysis }) {
  const client = getZaiClient();
  if (!client) return { text: null, reason: "AI interpretation is not configured", attempts: 0 };

  let correction = null;
  let last = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const { system, user } = buildInterpretationMessages({ question, analysis, correction });
    const raw = await client.completeJson({ system, user });
    const parsed = interpretationSchema.safeParse(raw);
    if (!parsed.success) {
      last = { ok: false, code: "STRUCTURE", reason: "The AI interpretation did not match the required structure" };
    } else {
      const check = validateInterpretation(parsed.data.interpretation, analysis, { question });
      if (check.ok) return { text: parsed.data.interpretation, reason: null, attempts: attempt };
      last = check;
    }
    correction = correctionFor(last);
  }
  const detail = last.code === "UNSUPPORTED_NUMBER" && last.detail ? ` (${last.detail.join(", ")})` : "";
  return { text: null, reason: `${last.reason}${detail}`, code: last.code, attempts: MAX_ATTEMPTS };
}

module.exports = { interpretResults, validateInterpretation, collectNumbers, extractNumbers, MAX_ATTEMPTS };
