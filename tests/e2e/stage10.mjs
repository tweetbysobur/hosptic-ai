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
    for (const [w, h] of [[1440, 900], [1280, 800], [820, 1180], [390, 844]]) {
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
      // Numbers and intervals are never cut off; the question box and its buttons stay on screen.
      const clipped = await resp.locator(".stat-cell dd, .resp-summary dd").evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent));
      check(`${tag}: summary and number strip values are not cut off`, clipped.length === 0, clipped.join(" | "));
      const controls = await page.locator(".composer textarea, .composer .send, .composer .add-ds").evaluateAll((els) => els.every((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= window.innerWidth; }));
      check(`${tag}: question box and its buttons are on screen`, controls);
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

  // Long names and a stricter threshold, at 1280 and 820px. The recorded ANOVA result is relabelled
  // (same numbers) to stress label layout, and given alpha 0.01 with p = 0.02.
  const long = JSON.parse(JSON.stringify(fixtures.ONE_WAY_ANOVA));
  const names = { "Ward A": "Obstetrics and Gynaecology Inpatient Ward (North Wing)", "Ward B": "Maternal and Neonatal High Dependency Unit", "Ward C": "Postnatal Recovery and Discharge Planning Ward" };
  long.methodology.variables = { outcome: "Total Length of Inpatient Stay in Days After Admission", group: "Admitting Ward or Clinical Unit Name" };
  long.methodology.alpha = 0.01;
  long.results.pValue = 0.02;
  long.results.pValueDisplay = "0.02";
  for (const g of long.results.groups) g.group = names[g.group] || g.group;
  for (const g of long.results.sampleSize.perGroup || []) g.group = names[g.group] || g.group;
  long.visualizationData.variable = long.methodology.variables.outcome;
  for (const g of long.visualizationData.groups) g.group = names[g.group] || g.group;
  for (const [w, h] of [[1280, 800], [820, 1180]]) {
    const { ctx, page } = await newPage({ width: w, height: h }, state);
    await page.goto(`${BASE}/app`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".home-head", { timeout: 30000 });
    await replay(page, long, datasetId);
    await ask(page, "Does total length of inpatient stay differ by admitting ward?");
    const resp = page.locator(".resp").last();
    // Charts load on demand, so wait until the box plot has drawn its group labels.
    await resp.locator(".chart-card svg g > title").first().waitFor({ state: "attached", timeout: 15000 });
    const result = await resp.locator(".resp-summary dl > div:has(dt:text-is('Result')) dd").textContent();
    check(`long names ${w}px: the verdict uses the analysis's threshold`, result.startsWith("Not statistically significant at the 1% level"), result);
    check(`long names ${w}px: no group is marked highest when not significant at that threshold`, (await resp.locator(".chart-card rect[stroke='var(--chart-highlight)']").count()) === 0);
    // Group labels are the first line of each custom tick (a <g> holding a <title> with the full name).
    const ticks = await resp.locator(".chart-card svg g").evaluateAll((gs) => gs.filter((g) => g.querySelector(":scope > title")).map((g) => g.querySelector(":scope > text").getBoundingClientRect()).map((r) => [r.left, r.right, r.top]));
    const axisTitles = await resp.locator(".chart-card svg text").evaluateAll((els) => els.filter((e) => e.getAttribute("transform")?.includes("rotate")).map((e) => { const r = e.getBoundingClientRect(); const box = e.closest("svg").getBoundingClientRect(); return { text: e.textContent, inside: r.top >= box.top - 1 && r.bottom <= box.bottom + 1 }; }));
    check(`long names ${w}px: the vertical axis title fits inside the chart`, axisTitles.length === 1 && axisTitles[0].inside && axisTitles[0].text.endsWith("…"), JSON.stringify(axisTitles));
    const sameRow = ticks.filter((t) => Math.abs(t[2] - ticks[0][2]) < 2).sort((a, b) => a[0] - b[0]);
    const overlap = sameRow.some((t, i) => i > 0 && t[0] < sameRow[i - 1][1]);
    check(`long names ${w}px: box plot labels do not overlap`, !overlap && sameRow.length === 3, `${sameRow.length} labels`);
    const summaryOk = await resp.locator(".resp-summary dd").evaluateAll((els) => els.every((e) => e.getBoundingClientRect().right <= window.innerWidth));
    check(`long names ${w}px: long variable names wrap inside the summary`, summaryOk && (await overflow(page)) <= 0);
    // Tooltip: hover the first box, read it, and check it stays inside the chart.
    await resp.locator(".chart-card").first().scrollIntoViewIfNeeded();
    const plot = await resp.locator(".chart-card .recharts-surface").first().boundingBox();
    await page.mouse.move(plot.x + plot.width / 6, plot.y + plot.height / 2);
    const tip = page.locator(".tip").first();
    await tip.waitFor({ timeout: 5000 });
    const tipText = await tip.textContent();
    const tipBox = await tip.boundingBox();
    check(`long names ${w}px: tooltip shows median, middle 50%, mean, range and records`, ["Median", "Middle 50%", "Mean", "Range", "Records"].every((k) => tipText.includes(k)) && !/NaN|undefined/.test(tipText), tipText);
    check(`long names ${w}px: tooltip stays on screen`, tipBox.x >= 0 && tipBox.x + tipBox.width <= w);
    if (SHOTS) {
      await page.screenshot({ path: `${SHOTS}/long-names-${w}.png` });
    }
    await ctx.close();
  }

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
