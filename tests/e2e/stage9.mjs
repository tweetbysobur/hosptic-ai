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

// The backend allows 20 sign-in requests per address in 15 minutes. Pages that only need the
// administrator reuse its saved session instead of signing in again.
let adminState = null;
async function newPage(viewport = { width: 1440, height: 900 }, storageState = undefined) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: SHOTS ? 2 : 1, storageState });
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
  const login = page.waitForResponse((r) => r.url().endsWith("/api/v1/auth/login"), { timeout: 30000 });
  await page.click("button[type=submit]");
  if ((await login).status() === 429) throw new Error("sign-in rate limit reached (429): wait 15 minutes before running again");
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
  adminState = await adminCtx.storageState();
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
  // Recent analyses: own conversation first, then the report, then the dataset.
  const recentSection = adminPage.locator(".home-sec", { hasText: "Recent analyses" });
  await adminPage.click(".sb-link:has-text('Home')");
  await homeReady(adminPage);
  const newest = (await pageApi(adminPage, "GET", "/analysis?pageSize=5")).json.data.items;
  await recentSection.locator(".home-row-main").first().click();
  await adminPage.waitForSelector(".ws-title-text", { timeout: 30000 });
  const convOpened = (await pageApi(adminPage, "GET", "/conversations")).json.data.items.find((c) => c.id === newest[0].conversationId);
  check("a recent analysis in your conversation opens that conversation", convOpened && (await adminPage.locator(".ws-title-text").textContent()).trim().startsWith(convOpened.title.replace(/[?.!]+$/, "").slice(0, 40)), convOpened?.title);
  // A report made from an analysis outside any of your conversations: created, opened, deleted.
  const outside = newest.find((a) => a.status === "COMPLETED" && (!a.conversationId || a.conversationId !== newest[0].conversationId));
  const made = (await pageApi(adminPage, "POST", "/reports", { analysisId: outside.id, title: "Home navigation check" })).json.data;
  await adminPage.reload({ waitUntil: "networkidle" });
  await adminPage.waitForSelector(".home-head");
  await homeReady(adminPage);
  const idx = newest.findIndex((a) => a.id === outside.id);
  await recentSection.locator(".home-row").nth(idx).locator(".home-row-main").click();
  await adminPage.waitForSelector(".rp-detail h1", { timeout: 30000 });
  check("a recent analysis with a report opens that report", (await adminPage.locator(".rp-detail h1").textContent()) === "Home navigation check");
  await pageApi(adminPage, "DELETE", `/reports/${made.id}`);
  // One with neither opens its dataset.
  await adminPage.reload({ waitUntil: "networkidle" });
  await adminPage.waitForSelector(".home-head");
  await homeReady(adminPage);
  const plain = newest.findIndex((a, i) => i !== 0 && a.conversationId !== newest[0].conversationId);
  await recentSection.locator(".home-row").nth(plain).locator(".home-row-main").click();
  await adminPage.waitForSelector(".ds-detail-head h1", { timeout: 30000 });
  check("a recent analysis with no conversation or report opens its dataset", (await adminPage.locator(".ds-detail-head h1").textContent()).trim().length > 0);
  for (const c of (await pageApi(adminPage, "GET", "/conversations")).json.data.items) if (c.title?.startsWith("Summarise length of stay")) await pageApi(adminPage, "DELETE", `/conversations/${c.id}`);

  // Loading and error states, by holding or failing one request.
  {
    const { ctx, page } = await newPage(undefined, adminState);
    await page.goto(`${BASE}/app`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".home-head", { timeout: 30000 });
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
    if (role === "VIEWER") {
      check("Viewer: no New analysis in the sidebar either", (await page.locator(".sb-new").count()) === 0);
      const writes = [];
      page.on("request", (r) => { if (r.method() !== "GET" && !r.url().includes("/auth/")) writes.push(r.url()); });
      await page.locator(".home-sec", { hasText: "Recent analyses" }).locator(".home-row-main").first().click();
      await page.waitForSelector(".ds-detail-head h1, .rp-detail h1", { timeout: 30000 });
      check("Viewer: a recent analysis opens a read-only page, never the analysis workspace", (await page.locator("#ask").count()) === 0 && (await page.locator(".ds-detail-actions button:has-text('Analyse'), [aria-label^='Rename'], [aria-label^='Delete']").count()) === 0 && writes.length === 0);
    }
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

  // ------------------------------------------------------------- first use, mocked
  // An organisation with no records, without creating one: the four list responses are replaced
  // with empty pages, and /auth/me with the same session in each role.
  const emptyPage = { success: true, data: { items: [], meta: { page: 1, pageSize: 100, total: 0, totalPages: 1 } } };
  const realMe = (await pageApi(adminPage, "GET", "/auth/me")).json.data;
  for (const [role, expected] of [["ORGANIZATION_ADMIN", ["Upload dataset", "Manage members"]], ["RESEARCHER", ["Upload dataset"]], ["ANALYST", []], ["VIEWER", []]]) {
    for (const [w, h] of role === "ORGANIZATION_ADMIN" ? [[1440, 900], [820, 1180], [390, 844]] : [[1440, 900]]) {
      const { ctx, page } = await newPage({ width: w, height: h }, adminState);
      await page.route(/\/api\/v1\/(datasets|reports|conversations|analysis)(\?.*)?$/, (route) => route.request().method() === "GET" ? route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(emptyPage) }) : route.continue());
      await page.route(/\/api\/v1\/auth\/me$/, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data: { ...realMe, role } }) }));
      await page.goto(`${BASE}/app`, { waitUntil: "networkidle" });
      await page.waitForSelector(".home-first", { timeout: 30000 });
      const steps = await page.locator(".home-first ol li").count();
      const b = await buttons(page);
      const label = `${role.toLowerCase()} ${w}px`;
      check(`first use (${label}): three-step guide, no totals, actions ${expected.join(", ") || "none"}`, steps === 3 && (await page.locator(".home-figures").count()) === 0 && JSON.stringify(b) === JSON.stringify(expected), b.join(", "));
      check(`first use (${label}): no horizontal overflow`, (await overflow(page)) <= 0);
      if (!expected.includes("Upload dataset")) check(`first use (${label}): says who can upload`, ((await page.locator(".home-first").textContent()) || "").includes("Ask one of them"));
      if (role === "ORGANIZATION_ADMIN" && w === 1440) {
        await shot(page, "home-first-use-1440");
        await page.click(".home-actions button:has-text('Upload dataset')");
        check("first use: Upload dataset opens the upload dialog", await page.waitForSelector(".modal input[type=file]", { state: "attached", timeout: 10000 }).then(() => true, () => false));
        await page.keyboard.press("Escape");
        await page.click(".home-actions button:has-text('Manage members')");
        check("first use: Manage members opens Settings on Members", await page.waitForSelector(".st-nav-item.on:has-text('Members')", { timeout: 10000 }).then(() => true, () => false));
      }
      if (role === "ORGANIZATION_ADMIN" && w === 390) await shot(page, "home-first-use-390");
      await ctx.close();
    }
  }

  // ------------------------------------------------------------- organisation with no datasets
  if (!empty.email) console.log("SKIPPED live first-use check: no E2E_EMPTY account (covered above with mocked lists)");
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
    const { ctx, page } = await newPage({ width: w, height: h }, adminState);
    await page.goto(`${BASE}/app`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".home-head", { timeout: 30000 });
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
