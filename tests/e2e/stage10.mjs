// Stage 10 answer presentation, in the browser, for every statistical method the backend supports.
//
// No analyses or conversations are created. POST /conversations and POST /analysis are answered
// with recorded results of the synthetic benchmark dataset (tests/fixtures/benchmark-analyses.json),
// so the real workspace renders real backend output. Everything else is the live backend.
// Accounts: E2E_ADMIN_* (benchmark administrator) and E2E_MEMBER_* (member of the benchmark
// organisation; its role is set to Analyst and back to Researcher).
// Environment: E2E_BASE_URL, optional E2E_SCREENSHOTS, E2E_PLAYWRIGHT, E2E_CHROMIUM.

import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require(process.env.E2E_PLAYWRIGHT || "playwright"));
} catch {
  console.log("SKIPPED: playwright is not installed");
  process.exit(0);
}
const BASE = process.env.E2E_BASE_URL;
const admin = { email: process.env.E2E_ADMIN_EMAIL, password: process.env.E2E_ADMIN_PASSWORD };
const member = { email: process.env.E2E_MEMBER_EMAIL, password: process.env.E2E_MEMBER_PASSWORD };
if (!BASE || !admin.email || !member.email) {
  console.log("SKIPPED: set E2E_BASE_URL and the account variables");
  process.exit(0);
}
const SHOTS = process.env.E2E_SCREENSHOTS || null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const fixtures = JSON.parse(readFileSync(new URL("../fixtures/benchmark-analyses.json", import.meta.url), "utf8"));

const results = [];
const check = (name, ok, detail = "") => { results.push(Boolean(ok)); console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? `  (${detail})` : ""}`); };
const consoleErrors = [];
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM, args: ["--no-sandbox"] });

async function newPage(viewport, storageState) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: SHOTS ? 2 : 1, storageState });
  const page = await ctx.newPage();
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
  page.on("pageerror", (e) => consoleErrors.push(e.message));
  return { ctx, page };
}
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const pageApi = (page, method, path, body) => page.evaluate(async ({ method, path, body }) => {
  const csrf = document.cookie.split("; ").find((c) => c.startsWith("csrf_token="))?.split("=")[1];
  const res = await fetch(`/api/v1${path}`, { method, headers: { "Content-Type": "application/json", ...(csrf ? { "X-CSRF-Token": decodeURIComponent(csrf) } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json().catch(() => null) };
}, { method, path, body });

async function signIn(page, account, orgName) {
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  await page.fill("#email", account.email);
  await page.fill("#password", account.password);
  const login = page.waitForResponse((r) => r.url().endsWith("/api/v1/auth/login"));
  await page.click("button[type=submit]");
  if ((await login).status() === 429) throw new Error("sign-in rate limit reached (429): wait 15 minutes");
  if (orgName) { await page.click(`button:has-text("${orgName}")`); }
  await page.waitForSelector(".home-head", { timeout: 30000 });
}

// Answers the two write requests of a new question with a recorded result for this dataset.
async function replay(page, analysis, datasetId) {
  const conversationId = "00000000-0000-4000-8000-0000000000c1";
  await page.route("**/api/v1/conversations", (route) => route.request().method() === "POST"
    ? route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ success: true, data: { id: conversationId, title: null, datasetId, dataset: { id: datasetId, name: "Synthetic maternity", available: true }, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), turnCount: 0, lastTurn: null } }) })
    : route.continue());
  await page.route("**/api/v1/analysis", (route) => route.request().method() === "POST"
    ? route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ success: true, data: { ...analysis, id: `00000000-0000-4000-8000-${String(Math.floor(Math.random() * 1e12)).padStart(12, "0")}`, datasetId, conversationId, context: { followUp: false, basedOn: null, separateAnalysis: true } } }) })
    : route.continue());
}
async function ask(page, question) {
  if (await page.locator('button[aria-label="Open menu"]').isVisible()) await page.click('button[aria-label="Open menu"]');
  await page.click(".sb-new");
  await page.waitForSelector(".composer .ds-chip", { timeout: 30000 });
  await page.fill("#ask", question);
  await page.click("button[aria-label='Send question']");
  await page.waitForSelector(".resp", { timeout: 30000 });
}

const { ctx: adminCtx, page: adminPage } = await newPage({ width: 1440, height: 900 });
try {
  await signIn(adminPage, admin);
  const state = await adminCtx.storageState();
  const datasetId = (await pageApi(adminPage, "GET", "/datasets")).json.data.items[0].id;
  const writes = [];

  for (const [type, a] of Object.entries(fixtures)) {
    for (const [w, h] of [[1440, 900], [390, 844]]) {
      const { ctx, page } = await newPage({ width: w, height: h }, state);
      page.on("request", (r) => { if (r.method() !== "GET" && !r.url().includes("/auth/") && !/\/api\/v1\/(analysis|conversations)$/.test(new URL(r.url()).pathname)) writes.push(r.url()); });
      await page.goto(`${BASE}/app`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector(".home-head", { timeout: 30000 });
      await replay(page, a, datasetId);
      await ask(page, a.question);
      const resp = page.locator(".resp").last();
      const text = await resp.textContent();
      const summary = Object.fromEntries(await resp.locator(".resp-summary dl > div").evaluateAll((els) => els.map((e) => [e.querySelector("dt").textContent, e.querySelector("dd").textContent])));
      const tag = `${type} ${w}px`;
      check(`${tag}: method, variables and sample are stated`, summary.Method === a.methodology.name && summary.Variables && summary.Sample, JSON.stringify(summary));
      if (typeof a.results.pValue === "number") {
        const sig = a.results.pValue < (a.methodology.alpha ?? 0.05);
        check(`${tag}: significance stated correctly`, summary.Result?.startsWith(sig ? "Statistically significant" : "Not statistically significant"), summary.Result);
      } else check(`${tag}: no significance verdict without a p-value`, summary.Result === undefined);
      check(`${tag}: limitations are visible without opening details`, await resp.locator("section[aria-label='Limitations'] li").first().isVisible());
      check(`${tag}: nothing reads undefined, NaN or null`, !/undefined|NaN|\bnull\b/.test(text));
      const chart = resp.locator(".chart-card svg.recharts-surface");
      if (a.visualizationData && ["histogram", "groupSummary", "scatter", "bar"].includes(a.visualizationData.type)) {
        await chart.first().waitFor({ timeout: 10000 });
        const box = await chart.first().boundingBox();
        check(`${tag}: chart drawn inside the answer`, box && box.width > 200 && box.x >= 0 && box.x + box.width <= w);
      }
      if (a.visualizationData?.type === "groupSummary") {
        const ticks = await resp.locator(".chart-card text").allTextContents();
        check(`${tag}: each group shows its sample size`, a.visualizationData.groups.every((g) => ticks.includes(`n = ${g.sampleSize}`)), ticks.filter((t) => t.startsWith("n =")).join(", "));
      }
      check(`${tag}: no horizontal overflow`, (await overflow(page)) <= 0);
      if (SHOTS && (w === 1440 || type === "INDEPENDENT_T_TEST")) {
        await resp.locator(".resp-headline").scrollIntoViewIfNeeded();
        await page.screenshot({ path: `${SHOTS}/answer-${type.toLowerCase()}-${w}-top.png` });
        await resp.locator(".stat-strip").scrollIntoViewIfNeeded();
        await page.screenshot({ path: `${SHOTS}/answer-${type.toLowerCase()}-${w}-evidence.png` });
      }
      await ctx.close();
    }
  }
  check("rendering the answers sent no other write requests", writes.length === 0, writes.slice(0, 3).join(", "));

  // Keyboard: Technical details opens from the keyboard and shows a focus ring.
  {
    const { ctx, page } = await newPage({ width: 1440, height: 900 }, state);
    await page.goto(`${BASE}/app`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".home-head");
    await replay(page, fixtures.ONE_WAY_ANOVA, datasetId);
    await ask(page, fixtures.ONE_WAY_ANOVA.question);
    const summaryEl = page.locator(".tech summary").last();
    // Reached with Tab, as a keyboard user would, so :focus-visible applies.
    await page.locator(".resp-explain").last().click();
    for (let i = 0; i < 40 && !(await summaryEl.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
    const outline = await summaryEl.evaluate((el) => { const c = getComputedStyle(el); return `${c.outlineStyle} ${c.outlineWidth}`; });
    await page.keyboard.press("Enter");
    check("Technical details open from the keyboard", await page.locator(".tech[open]").count() === 1);
    check("focused controls show a focus outline", !/^none/.test(outline), outline);
    // The placeholder suggests a question built from the dataset's own columns.
    await page.click(".sb-new");
    const ph = await page.locator("#ask").getAttribute("placeholder");
    check("the question box suggests a question about the selected dataset", /^Ask about Synthetic maternity, for example: /.test(ph), ph);
    await ctx.close();
  }

  // Analyst: can ask, cannot create reports. Viewer: no analysis workspace at all.
  const row = (await pageApi(adminPage, "GET", "/organization/members")).json.data;
  const m = (Array.isArray(row) ? row : row.items).find((x) => x.user?.email === member.email);
  for (const role of ["ANALYST", "VIEWER"]) {
    await pageApi(adminPage, "PATCH", `/organization/members/${m.id}`, { role });
    const { ctx, page } = await newPage({ width: 1440, height: 900 });
    await signIn(page, member, "Explanation Benchmark");
    if (role === "ANALYST") {
      await replay(page, fixtures.INDEPENDENT_T_TEST, datasetId);
      await ask(page, fixtures.INDEPENDENT_T_TEST.question);
      check("Analyst sees the full answer but no Create PDF report", (await page.locator(".resp-summary").count()) === 1 && (await page.locator("button:has-text('Create PDF report')").count()) === 0);
      const refused = await pageApi(page, "POST", "/reports", { analysisId: "00000000-0000-4000-8000-000000000001" });
      check("backend refuses an Analyst creating a report", refused.status === 403, String(refused.status));
    } else {
      check("Viewer has no New analysis and no question box", (await page.locator(".sb-new").count()) === 0 && (await page.locator("#ask").count()) === 0);
      const refused = await pageApi(page, "POST", "/analysis", { datasetId, question: "Summarise length of stay" });
      check("backend refuses a Viewer running an analysis", refused.status === 403, String(refused.status));
    }
    await ctx.close();
  }
} catch (error) {
  check("run completed", false, error.message.split("\n")[0]);
} finally {
  const data = (await pageApi(adminPage, "GET", "/organization/members").catch(() => null))?.json?.data;
  const m = (Array.isArray(data) ? data : data?.items || []).find((x) => x.user?.email === member.email);
  if (m && m.role !== "RESEARCHER") await pageApi(adminPage, "PATCH", `/organization/members/${m.id}`, { role: "RESEARCHER" }).catch(() => {});
  await browser.close();
}
const relevant = consoleErrors.filter((e) => !/status of (401|403|404)/.test(e));
check("no console errors", relevant.length === 0, relevant.slice(0, 3).join(" | "));
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
