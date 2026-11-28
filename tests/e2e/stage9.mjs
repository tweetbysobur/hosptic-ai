// Stage 9 Home checks against a running frontend connected to the live backend.
//
// Accounts (existing ones, never created here):
//   E2E_ADMIN_*   administrator of the synthetic benchmark organisation (datasets, no reports)
//   E2E_MEMBER_*  account that administers its own sample organisation (datasets and reports) and
//                 is also a member of the benchmark organisation; its role there is changed during
//                 the run and set back to Researcher at the end
//   E2E_EMPTY_*   optional: administrator of an organisation with no datasets
// Environment: E2E_BASE_URL, optional E2E_SCREENSHOTS, E2E_PLAYWRIGHT, E2E_CHROMIUM.

import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require(process.env.E2E_PLAYWRIGHT || "playwright"));
} catch {
  console.log("SKIPPED: playwright is not installed");
  process.exit(0);
}
const BASE = process.env.E2E_BASE_URL;
const acct = (p) => ({ email: process.env[`E2E_${p}_EMAIL`], password: process.env[`E2E_${p}_PASSWORD`] });
const admin = acct("ADMIN");
const member = acct("MEMBER");
const empty = acct("EMPTY");
if (!BASE || !admin.email || !member.email) {
  console.log("SKIPPED: set E2E_BASE_URL and the account variables");
  process.exit(0);
}
const SHOTS = process.env.E2E_SCREENSHOTS || null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const BENCH = "Explanation Benchmark";

const results = [];
const check = (name, ok, detail = "") => { results.push({ ok: Boolean(ok) }); console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? `  (${detail})` : ""}`); };
const consoleErrors = [];
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM, args: ["--no-sandbox"] });

async function newPage(viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: SHOTS ? 2 : 1 });
  const page = await ctx.newPage();
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(`${page.url()} ${m.text()}`); });
  page.on("pageerror", (e) => consoleErrors.push(`${page.url()} ${e.message}`));
  return { ctx, page };
}
const shot = async (page, name, full = true) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: full }); };
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const pageApi = (page, method, path, body) => page.evaluate(async ({ method, path, body }) => {
  const csrf = document.cookie.split("; ").find((c) => c.startsWith("csrf_token="))?.split("=")[1];
  const res = await fetch(`/api/v1${path}`, { method, headers: { "Content-Type": "application/json", ...(csrf ? { "X-CSRF-Token": decodeURIComponent(csrf) } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json().catch(() => null) };
}, { method, path, body });

async function signInTo(page, account, orgName) {
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  await page.fill("#email", account.email);
  await page.fill("#password", account.password);
  await page.click("button[type=submit]");
  if (orgName) {
    await page.waitForSelector(`button:has-text("${orgName}")`, { timeout: 30000 });
    await page.click(`button:has-text("${orgName}")`);
  }
  await page.waitForURL(/\/app/, { timeout: 30000 });
  await page.waitForSelector(".home-head", { timeout: 30000 });
}
const homeReady = (page) => page.waitForFunction(() => !document.querySelector(".home [role=status], .home .sk-num"), null, { timeout: 30000 });
async function memberRow(adminPage) {
  const data = (await pageApi(adminPage, "GET", "/organization/members")).json?.data;
  const items = Array.isArray(data) ? data : data?.items || [];
  return items.find((x) => x.user?.email === member.email);
}
const setRole = async (adminPage, role) => pageApi(adminPage, "PATCH", `/organization/members/${(await memberRow(adminPage)).id}`, { role });
const buttons = async (page) => (await page.locator(".home-actions button").allTextContents()).map((t) => t.trim());

const { ctx: adminCtx, page: adminPage } = await newPage();
try {
  // ------------------------------------------------------------- administrator, benchmark org
  const requests = [];
  adminPage.on("request", (r) => { const u = new URL(r.url()); if (u.pathname.startsWith("/api/v1/") && !u.pathname.startsWith("/api/v1/auth/")) requests.push(`${r.method()} ${u.pathname}`); });
  await signInTo(adminPage, admin);
  await homeReady(adminPage);
  await adminPage.waitForTimeout(1500);
  check("Home is the first page after sign-in", (await adminPage.locator(".sb-link[aria-current=page]").textContent()).trim() === "Home");
  check("Home loads with four list requests and no per-item requests", requests.length === 4 && !requests.some((r) => /\/(datasets|reports|analysis)\/[0-9a-f-]{36}/.test(r)), requests.join(", "));
  const org = await adminPage.locator(".home-org").textContent();
  check("greeting names the person, organisation and role", /^Good (morning|afternoon|evening), Benchmark$/.test((await adminPage.locator(".home-hello h1").textContent()).trim()) && org.includes(BENCH) && org.includes("Administrator"), org);
  // Totals equal the API's own counts.
  const ds = (await pageApi(adminPage, "GET", "/datasets?pageSize=100")).json.data;
  const rp = (await pageApi(adminPage, "GET", "/reports?pageSize=100")).json.data;
  const an = (await pageApi(adminPage, "GET", "/analysis?pageSize=1")).json.data;
  const figs = await adminPage.locator(".home-figure dd.tnum").allTextContents();
  check("totals match the backend counts", figs[0] === String(ds.meta.total) && figs[1] === String(rp.meta.total) && figs[2] === an.meta.total.toLocaleString("en-GB"), `${figs.join("/")} vs ${ds.meta.total}/${rp.meta.total}/${an.meta.total}`);
  const recentQ = await adminPage.locator("#home-Recent\\ analyses").locator("xpath=../..").locator(".home-row-title").allTextContents();
  const apiRecent = (await pageApi(adminPage, "GET", "/analysis?pageSize=5")).json.data.items.map((a) => a.question);
  check("recent analyses are the organisation's five newest", JSON.stringify(recentQ) === JSON.stringify(apiRecent));
  check("administrator actions: New analysis, Upload dataset, Manage members", JSON.stringify(await buttons(adminPage)) === JSON.stringify(["New analysis", "Upload dataset", "Manage members"]));
  check("an organisation with no reports says how to create one", ((await adminPage.locator(".home-sec", { hasText: "Recent reports" }).textContent()) || "").includes("Create PDF report"));
  await shot(adminPage, "home-admin-1440");
  await adminPage.click(".home-actions button:has-text('Manage members')");
  await adminPage.waitForSelector(".st-nav-item.on:has-text('Members')");
  check("Manage members opens Settings on Members", true);
  await adminPage.click(".sb-link:has-text('Home')");
  await adminPage.waitForSelector(".home-head");
  await adminPage.click(".home-sec:has-text('Recent datasets') .home-row-main");
  await adminPage.waitForSelector(".ds-detail-head h1");
  check("a recent dataset opens its page", true);
  await adminPage.click(".sb-link:has-text('Home')");
  await adminPage.click(".home-actions button:has-text('New analysis')");
  check("New analysis opens the analysis workspace", await adminPage.waitForSelector("#ask").then(() => true));

  // Conversation navigation: one short conversation, continued from Home, then deleted.
  await adminPage.fill("#ask", "Summarise length of stay");
  await adminPage.click("button[aria-label='Send question']");
  await adminPage.waitForSelector(".resp", { timeout: 200000 });
  await adminPage.click(".sb-link:has-text('Home')");
  await adminPage.waitForSelector(".home-sec:has-text('Your conversations') .home-row-main");
  await adminPage.click(".home-sec:has-text('Your conversations') .home-row-main");
  await adminPage.waitForSelector(".resp", { timeout: 30000 });
  check("a recent conversation reopens with its answer", (await adminPage.locator(".ws-title-text").textContent()).startsWith("Summarise length of stay"));
  for (const c of (await pageApi(adminPage, "GET", "/conversations")).json.data.items) if (c.title?.startsWith("Summarise length of stay")) await pageApi(adminPage, "DELETE", `/conversations/${c.id}`);

  // Loading and error states, by holding or failing one request.
  {
    const { ctx, page } = await newPage();
    await signInTo(page, admin);
    await page.route("**/api/v1/analysis?*", (route) => route.abort());
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector(".home-sec:has-text('Recent analyses') .home-inline", { timeout: 30000 });
    check("a failed section says so and offers Try again, the rest still loads", (await page.locator(".home-sec:has-text('Recent datasets') .home-row").count()) > 0);
    await page.unroute("**/api/v1/analysis?*");
    await page.click(".home-sec:has-text('Recent analyses') .home-inline");
    await page.waitForSelector(".home-sec:has-text('Recent analyses') .home-row", { timeout: 30000 });
    check("Try again recovers the section", true);
    let release;
    const held = new Promise((r) => { release = r; });
    await page.route("**/api/v1/reports?*", async (route) => { await held; await route.continue(); });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector(".home-sec:has-text('Recent reports') [role=status]", { timeout: 30000 });
    await shot(page, "home-loading", false);
    check("sections show a loading state while their list loads", true);
    release();
    await ctx.close();
  }

  // ------------------------------------------------------------- roles in the benchmark org
  for (const [role, label, expected, conv] of [
    ["RESEARCHER", "Researcher", ["New analysis", "Upload dataset"], true],
    ["ANALYST", "Analyst", ["New analysis"], true],
    ["VIEWER", "Viewer", [], false],
  ]) {
    await setRole(adminPage, role);
    const { ctx, page } = await newPage();
    await signInTo(page, member, BENCH);
    await homeReady(page);
    const b = await buttons(page);
    check(`${label}: actions are ${expected.join(", ") || "none"}`, JSON.stringify(b) === JSON.stringify(expected), b.join(", "));
    check(`${label}: conversations section ${conv ? "shown" : "hidden"}`, (await page.locator(".home-sec:has-text('Your conversations')").count()) === (conv ? 1 : 0));
    check(`${label}: role named in the greeting`, (await page.locator(".home-org").textContent()).includes(label));
    if (role === "RESEARCHER") check("Researcher: own uploads are counted", ((await page.locator(".home-note").textContent()) || "").includes("You have uploaded 0 datasets"));
    if (role === "VIEWER") check("Viewer: no New analysis in the sidebar either", (await page.locator(".sb-new").count()) === 0);
    await shot(page, `home-${role.toLowerCase()}-1440`);
    await ctx.close();
  }
  await setRole(adminPage, "RESEARCHER");

  // ------------------------------------------------------------- organisation with datasets and reports
  {
    const { ctx, page } = await newPage();
    await signInTo(page, member, "Sample Hospital");
    await homeReady(page);
    const rows = page.locator(".home-sec:has-text('Recent reports') .home-row-main");
    check("an organisation with reports lists them with dataset and author", (await rows.count()) >= 1 && ((await page.locator(".home-sec:has-text('Recent reports') .home-row-meta").first().textContent()) || "").split(" · ").length >= 3);
    await rows.first().click();
    await page.waitForSelector(".rp-detail h1");
    check("a recent report opens its page", true);
    await ctx.close();
  }

  // ------------------------------------------------------------- organisation with no datasets
  if (!empty.email) console.log("SKIPPED first-use check: no E2E_EMPTY account");
  else {
    const { ctx, page } = await newPage();
    await signInTo(page, empty);
    await homeReady(page);
    check("a new organisation sees the first-use guide instead of empty totals", (await page.locator(".home-first").count()) === 1 && (await page.locator(".home-figures").count()) === 0);
    check("first-use guide offers Upload dataset as the main action", JSON.stringify(await buttons(page)) === JSON.stringify(["Upload dataset", "Manage members"]) && (await page.locator(".home-actions .btn.primary").textContent()).includes("Upload dataset"));
    await shot(page, "home-empty-1440");
    await ctx.close();
  }

  // ------------------------------------------------------------- responsive
  for (const [w, h] of [[1440, 900], [1280, 800], [820, 1180], [390, 844]]) {
    const { ctx, page } = await newPage({ width: w, height: h });
    await signInTo(page, admin);
    await homeReady(page);
    const o = await overflow(page);
    const visible = await page.locator(".home-actions button").evaluateAll((els) => els.every((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right <= window.innerWidth; }));
    check(`${w}px: Home has no horizontal overflow and every action is on screen`, o <= 0 && visible, `overflow ${o}`);
    await shot(page, `home-${w}`);
    await ctx.close();
  }
} catch (error) {
  check("run completed", false, error.message.split("\n")[0]);
} finally {
  const row = await memberRow(adminPage).catch(() => null);
  if (row && row.role !== "RESEARCHER") await pageApi(adminPage, "PATCH", `/organization/members/${row.id}`, { role: "RESEARCHER" }).catch(() => {});
  await browser.close();
}
const relevant = consoleErrors.filter((e) => !/status of (401|403|404|422)|net::ERR_FAILED/.test(e));
check("no console errors", relevant.length === 0, relevant.slice(0, 3).join(" | "));
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
