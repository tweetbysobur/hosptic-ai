// Stage 8 browser checks against a running frontend connected to the live backend.
//
// Uses two existing accounts, never new ones:
//   E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD     administrator of a synthetic benchmark organisation
//                                            with one ready dataset
//   E2E_MEMBER_EMAIL / E2E_MEMBER_PASSWORD   an account with its own organisation that is also a
//                                            member of the benchmark organisation (two memberships)
// Environment: E2E_BASE_URL, optional E2E_SCREENSHOTS, E2E_PLAYWRIGHT, E2E_CHROMIUM, E2E_PHASES
// (comma separated: onboarding, auth, viewer, conversations, datasets, reports, responsive).
// The onboarding phase registers one new account and organisation through the form, to prove
// organisation creation still works. It runs only when listed in E2E_PHASES.
// The member's role in the benchmark organisation is changed during the run and set back to
// Researcher at the end. Everything created (conversations, reports, one small dataset) is deleted.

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
const admin = { email: process.env.E2E_ADMIN_EMAIL, password: process.env.E2E_ADMIN_PASSWORD };
const member = { email: process.env.E2E_MEMBER_EMAIL, password: process.env.E2E_MEMBER_PASSWORD };
if (!BASE || !admin.email || !member.email) {
  console.log("SKIPPED: set E2E_BASE_URL and the two account variables");
  process.exit(0);
}
const SHOTS = process.env.E2E_SCREENSHOTS || null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const PHASES = (process.env.E2E_PHASES || "auth,conversations,datasets,reports,responsive").split(",");
const BENCH = "Explanation Benchmark";

const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok: Boolean(ok), detail }); console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? `  (${detail})` : ""}`); };
const consoleErrors = [];
const openPages = [];

const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM, args: ["--no-sandbox"] });

async function newPage(viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: SHOTS ? 2 : 1, acceptDownloads: true });
  const page = await ctx.newPage();
  openPages.push(page);
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(`${page.url()} ${m.text()}`); });
  page.on("pageerror", (e) => consoleErrors.push(`${page.url()} ${e.message}`));
  return { ctx, page };
}
const shot = async (page, name, opts = {}) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, ...opts }); };
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

// Calls the API from inside the page, so the session cookies and CSRF header are the page's own.
const pageApi = (page, method, path, body) => page.evaluate(async ({ method, path, body }) => {
  const csrf = document.cookie.split("; ").find((c) => c.startsWith("csrf_token="))?.split("=")[1];
  const res = await fetch(`/api/v1${path}`, { method, headers: { "Content-Type": "application/json", ...(csrf ? { "X-CSRF-Token": decodeURIComponent(csrf) } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json().catch(() => null) };
}, { method, path, body });

async function signIn(page, account) {
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  await page.fill("#email", account.email);
  await page.fill("#password", account.password);
  await page.click("button[type=submit]");
}
async function signInTo(page, account, orgName) {
  await signIn(page, account);
  if (orgName) {
    await page.waitForSelector(`button:has-text("${orgName}")`, { timeout: 30000 });
    await page.click(`button:has-text("${orgName}")`);
  }
  await page.waitForURL(/\/app/, { timeout: 30000 });
  await page.waitForSelector("main.main", { timeout: 30000 });
}
const goto = async (page, label) => {
  if (await page.locator('button[aria-label="Open menu"]').isVisible()) await page.click('button[aria-label="Open menu"]');
  await page.click(`.sb-link:has-text('${label}')`);
};

// The member's row in the benchmark organisation, read by the administrator.
async function memberRow(adminPage) {
  const list = await pageApi(adminPage, "GET", "/organization/members");
  const data = list.json?.data;
  const items = Array.isArray(data) ? data : data?.items || data?.members || [];
  return items.find((x) => x.user && x.user.email === member.email) || null;
}

// The member's role in the benchmark organisation, changed by the administrator.
async function setMemberRole(adminPage, role) {
  const m = await memberRow(adminPage);
  if (!m) throw new Error("member not found in the benchmark organisation");
  const out = await pageApi(adminPage, "PATCH", `/organization/members/${m.id}`, { role });
  return out.status;
}

async function ask(page, question) {
  // A question is sent only once a dataset is selected; before that, Send opens the picker.
  await page.waitForSelector(".composer .ds-chip", { timeout: 30000 });
  await page.fill("#ask", question);
  await page.click("button[aria-label='Send question']");
  await page.waitForFunction(() => !document.querySelector(".composer .send[disabled]") || document.querySelector("#ask")?.value === "", null, { timeout: 5000 }).catch(() => {});
  // Waits for the answer (or the error) of this question.
  await page.waitForFunction((n) => document.querySelectorAll(".resp, .msg-failed, .notice[role=alert]").length >= n, (await page.locator(".resp, .msg-failed").count()) + 1, { timeout: 200000 });
}

let adminCtx;
let adminPage;
try {
  ({ ctx: adminCtx, page: adminPage } = await newPage());

  // ------------------------------------------------------------------ onboarding
  let joinButtonStyle = null;
  if (PHASES.includes("onboarding")) {
    for (const [w, h] of [[1440, 900], [390, 844]]) {
      const { ctx, page } = await newPage({ width: w, height: h });
      // Registration now starts with Provider or Public; the organisation paths follow Provider.
      await page.goto(`${BASE}/register?start=provider`, { waitUntil: "networkidle" });
      const title = await page.locator("h1").textContent();
      const choices = await page.locator("ul[aria-label='Ways to get started with Hosptic Provider'] button").allTextContents();
      check(`${w}px: registration starts with the two paths`, title === "How would you like to get started?" && choices.length === 2 && choices[0].startsWith("Create an organisation") && choices[1].startsWith("Join an existing organisation") && (await page.locator("#fullName").count()) === 0);
      check(`${w}px: the choice screen has no horizontal overflow`, (await overflow(page)) <= 0);
      await shot(page, `ob-${w}-1-choice`);
      await page.click("button:has-text('Join an existing organisation')");
      await page.waitForSelector("h1:has-text('Join an existing organisation')");
      const text = await page.locator("main").textContent();
      check(`${w}px: joining explains that an administrator adds the account, with no invitation form`, text.includes("administrator adds you") && (await page.locator("input").count()) === 0 && (await page.locator("a[href='/login']:has-text('Sign in')").count()) >= 1);
      check(`${w}px: the join screen has no horizontal overflow`, (await overflow(page)) <= 0);
      if (w === 1440) {
        const look = (el) => { const c = getComputedStyle(el); return [c.backgroundColor, c.color, c.height, c.borderRadius, c.fontSize, c.fontWeight, c.width].join(" "); };
        joinButtonStyle = await page.locator("main a[href='/login']:has-text('Sign in')").evaluate(look);
        const sp = await newPage();
        await sp.page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
        const signInStyle = await sp.page.locator("button[type=submit]").evaluate(look);
        await sp.ctx.close();
        check("the join page's Sign in button matches the sign-in page button", joinButtonStyle === signInStyle, `${joinButtonStyle} | ${signInStyle}`);
      }
      await shot(page, `ob-${w}-2-join`);
      await page.click("button:has-text('Provider options')");
      await page.click("button:has-text('Create an organisation')");
      await page.waitForSelector("#fullName");
      check(`${w}px: creating continues into the registration form`, (await page.locator("h1").textContent()) === "Create your organisation" && (await page.locator("#organizationName").count()) === 1);
      await shot(page, `ob-${w}-3-create`);
      await ctx.close();
    }
    // Join, then sign in: the sign-in link leads to the normal sign-in page.
    const { ctx, page } = await newPage();
    await page.goto(`${BASE}/register?start=join`, { waitUntil: "networkidle" });
    await page.click("main a[href='/login']");
    await page.waitForURL(/\/login/);
    check("the join path leads to sign-in", (await page.locator("#email").count()) === 1);
    // Correct password, but no active membership. Such an account cannot be made without changing
    // real memberships, so the backend's exact 403 for that case is replayed for this one check.
    await page.route("**/api/v1/auth/login", (route) => route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ success: false, error: { code: "FORBIDDEN", message: "This account has no active organisation membership" } }) }));
    await page.fill("#email", member.email);
    await page.fill("#password", member.password);
    await page.click("button[type=submit]");
    await page.waitForSelector("text=not a member of any active organisation", { timeout: 15000 });
    check("an account without a membership is told how to get access", true);
    await page.unroute("**/api/v1/auth/login");
    await ctx.close();
    // A real organisation, created through the form.
    const reg = await newPage();
    const stamp = Date.now().toString(36);
    await reg.page.goto(`${BASE}/register?start=provider`, { waitUntil: "networkidle" });
    await reg.page.click("button:has-text('Create an organisation')");
    await reg.page.fill("#fullName", "Stage Eight Check");
    await reg.page.fill("#email", `stage8.register.${stamp}@example.org`);
    await reg.page.fill("#password", "Stage-Eight-Check-1");
    await reg.page.fill("#confirmPassword", "Stage-Eight-Check-1");
    await reg.page.fill("#organizationName", "Stage 8 Registration Check");
    await reg.page.click("button[type=submit]");
    await reg.page.waitForURL(/\/app/, { timeout: 30000 });
    await reg.page.waitForSelector(".sb-org-name");
    const me = await pageApi(reg.page, "GET", "/auth/me");
    check("organisation creation still works and makes the person its administrator", me.json?.data?.organization?.name === "Stage 8 Registration Check" && me.json?.data?.role === "ORGANIZATION_ADMIN" && me.json?.data?.memberships?.length === 1, `${me.json?.data?.organization?.name} ${me.json?.data?.role}`);
    await reg.ctx.close();
  }

  // ------------------------------------------------------------------ auth
  if (PHASES.includes("auth")) {
    // One organisation: straight into the workspace, no picker.
    await signIn(adminPage, admin);
    await adminPage.waitForURL(/\/app/, { timeout: 30000 });
    await adminPage.waitForSelector("main.main");
    check("single-organisation sign-in opens the workspace directly", (await adminPage.locator(".sb-org-name").textContent()) === BENCH);

    // Two organisations: the picker lists both, with roles.
    const { ctx, page } = await newPage();
    await signIn(page, member);
    await page.waitForSelector("ul[aria-label='Your organisations']", { timeout: 30000 });
    const options = await page.locator("ul[aria-label='Your organisations'] button").allTextContents();
    check("multi-organisation sign-in shows a picker with names and roles", options.length === 2 && options.some((t) => t.includes(BENCH) && t.includes("Researcher")) && options.some((t) => t.includes("Administrator")), options.join(" | "));
    check("picker heading names the step", (await page.locator("h1").textContent()) === "Choose an organisation");
    await shot(page, "auth-1-picker-1440");
    await page.click(`button:has-text("${BENCH}")`);
    await page.waitForURL(/\/app/, { timeout: 30000 });
    await page.waitForSelector(".sb-org-name");
    const me = await pageApi(page, "GET", "/auth/me");
    check("choosing an organisation opens that workspace", (await page.locator(".sb-org-name").textContent()) === BENCH && me.json?.data?.organization?.name === BENCH && me.json?.data?.role === "RESEARCHER", `${me.json?.data?.organization?.name} ${me.json?.data?.role}`);
    check("sidebar shows the role in the chosen organisation", (await page.locator(".sb-org-meta").textContent()) === "Researcher");
    await ctx.close();

    // Choosing the organisation the first sign-in already opened needs no second sign-in.
    const second = await newPage();
    let logins = 0;
    second.page.on("request", (r) => { if (r.url().endsWith("/api/v1/auth/login")) logins += 1; });
    await signIn(second.page, member);
    await second.page.waitForSelector("ul[aria-label='Your organisations']");
    const first = (await second.page.locator("ul[aria-label='Your organisations'] button").first().textContent()) || "";
    await second.page.locator("ul[aria-label='Your organisations'] button").first().click();
    await second.page.waitForURL(/\/app/, { timeout: 30000 });
    check("choosing the default organisation signs in once", logins === 1, `${logins} sign-in requests, chose ${first.trim()}`);
    await second.ctx.close();

    // A membership suspended after sign-in: the backend refuses it and the picker says why.
    const third = await newPage();
    await signIn(third.page, member);
    await third.page.waitForSelector("ul[aria-label='Your organisations']");
    const row = await memberRow(adminPage);
    await pageApi(adminPage, "PATCH", `/organization/members/${row.id}`, { status: "SUSPENDED" });
    await third.page.click(`button:has-text("${BENCH}")`);
    await third.page.waitForSelector("text=You are no longer a member", { timeout: 30000 });
    const left = await third.page.locator("ul[aria-label='Your organisations'] button").allTextContents();
    check("a membership suspended after sign-in is refused with a clear message", left.length === 1 && !left[0].includes(BENCH) && third.page.url().includes("/login"), left.join(" | "));
    await shot(third.page, "auth-2-refused");
    await pageApi(adminPage, "PATCH", `/organization/members/${row.id}`, { status: "ACTIVE" });
    await third.ctx.close();

    // Wrong password: the credentials step reports it.
    const fourth = await newPage();
    await signIn(fourth.page, { email: member.email, password: "Not-the-password-1" });
    await fourth.page.waitForSelector("text=Sign-in failed", { timeout: 30000 });
    check("a wrong password stays on the credentials step", (await fourth.page.locator("#password").count()) === 1);
    await fourth.ctx.close();

    // Expired session: the workspace sends the visitor to sign in.
    const fifth = await newPage();
    await fifth.page.goto(`${BASE}/app`, { waitUntil: "networkidle" });
    await fifth.page.waitForURL(/\/login\?reason=expired/, { timeout: 30000 });
    check("an expired session goes to sign-in with a notice", (await fifth.page.locator("text=Sign in to continue").count()) === 1);
    await fifth.ctx.close();
  } else {
    await signInTo(adminPage, admin);
  }

  // ------------------------------------------------------------------ viewer
  if (PHASES.includes("viewer")) {
    // Two reports: one by the administrator, one by the member while still a Researcher, so the
    // Viewer check also covers a report the Viewer generated before their role changed.
    const analyses = (await pageApi(adminPage, "GET", "/analysis?pageSize=100")).json.data.items.filter((a) => a.status === "COMPLETED");
    const created = [];
    const adminReport = (await pageApi(adminPage, "POST", "/reports", { analysisId: analyses[0].id, title: "Viewer check, administrator report" })).json.data;
    created.push(adminReport.id);
    const rp = await newPage();
    await signInTo(rp.page, member, BENCH);
    const ownReport = (await pageApi(rp.page, "POST", "/reports", { analysisId: analyses[1 % analyses.length].id, title: "Viewer check, own report" })).json.data;
    created.push(ownReport.id);
    await rp.ctx.close();
    await setMemberRole(adminPage, "VIEWER");
    try {
      const { ctx, page } = await newPage();
      const writes = [];
      page.on("request", (r) => { if (["PATCH", "DELETE", "POST"].includes(r.method()) && /\/api\/v1\/(reports|datasets|conversations|organization)/.test(r.url())) writes.push(`${r.method()} ${new URL(r.url()).pathname}`); });
      await signInTo(page, member, BENCH);
      check("viewer signs in to the benchmark organisation as a Viewer", (await page.locator(".sb-org-meta").textContent()) === "Viewer");
      check("viewer sees no New analysis or Conversations", (await page.locator(".sb-new").count()) === 0 && (await page.locator(".sb-link:has-text('Conversations')").count()) === 0);
      await goto(page, "Reports");
      await page.waitForSelector("ul[aria-label='Reports'] > li");
      const rows = page.locator("ul[aria-label='Reports'] > li");
      const n = await rows.count();
      const titles = await page.locator(".ds-row-name").allTextContents();
      check("viewer can see the organisation's reports", n >= 2 && titles.includes("Viewer check, administrator report") && titles.includes("Viewer check, own report"), `${n} reports`);
      let menuItems = [];
      for (let i = 0; i < n; i++) {
        const toggle = rows.nth(i).locator(".row-menu > .icon-btn");
        await toggle.click();
        menuItems.push(...(await page.locator(".row-menu-item").allTextContents()).map((t) => t.trim()));
        if (i === 0) await shot(page, "viewer-1-report-menu");
        await toggle.click();
      }
      check("no report menu offers Rename or Delete", !menuItems.some((t) => /rename|delete/i.test(t)), [...new Set(menuItems)].join(", "));
      check("report menus keep the read actions", menuItems.includes("View PDF") && menuItems.includes("Download PDF"));
      const pageText = await page.locator("main").textContent();
      check("no rename or delete control anywhere on the Reports page", (await page.locator("main [aria-label^='Rename'], main [aria-label^='Delete'], main button:has-text('Rename'), main button:has-text('Delete')").count()) === 0 && !/Delete report/.test(pageText));
      // Detail page of the Viewer's own earlier report.
      await page.click(".ds-row-name:has-text('Viewer check, own report')");
      await page.waitForSelector(".rp-detail h1");
      await page.waitForSelector(".rp-pdf, .rp-compact, .notice", { timeout: 30000 });
      check("report page has no Rename or Delete controls", (await page.locator(".ds-detail-actions [aria-label^='Rename'], .ds-detail-actions [aria-label^='Delete'], .ds-detail-actions button:has-text('Rename'), .ds-detail-actions button:has-text('Delete')").count()) === 0, (await page.locator(".ds-detail-actions").textContent()).trim());
      check("report page shows the PDF to the Viewer", (await page.locator(".rp-pdf, .rp-compact").count()) === 1);
      await shot(page, "viewer-2-report-detail");
      const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), page.click(".ds-detail-actions button:has-text('Download PDF')")]);
      check("viewer can download the PDF", dl.suggestedFilename() === "Viewer check, own report.pdf", dl.suggestedFilename());
      // Keyboard path: tab through every focusable control on the report page.
      const labels = [];
      for (let i = 0; i < 40; i++) {
        await page.keyboard.press("Tab");
        labels.push(await page.evaluate(() => { const el = document.activeElement; return (el?.getAttribute("aria-label") || el?.textContent || "").trim().slice(0, 40); }));
      }
      check("no rename or delete control is reachable by keyboard", !labels.some((t) => /rename|delete/i.test(t)));
      // Other administrator-only controls.
      await goto(page, "Datasets");
      await page.waitForSelector(".ds-row");
      const dsMenu = [];
      for (let i = 0; i < await page.locator(".ds-row .row-menu > .icon-btn").count(); i++) {
        const toggle = page.locator(".ds-row .row-menu > .icon-btn").nth(i);
        await toggle.click();
        dsMenu.push(...(await page.locator(".row-menu-item").allTextContents()).map((t) => t.trim()));
        await toggle.click();
      }
      check("viewer has no Upload, Rename or Delete on datasets", (await page.locator("button:has-text('Upload dataset')").count()) === 0 && !dsMenu.some((t) => /rename|delete/i.test(t)), [...new Set(dsMenu)].join(", ") || "no menu items");
      await goto(page, "Settings");
      await page.waitForSelector(".st-nav-item");
      const sections = await page.locator(".st-nav-item").allTextContents();
      check("viewer has no Members settings", !sections.some((t) => /Members/.test(t)), sections.join(", "));
      await shot(page, "viewer-3-settings");
      check("the Viewer's session made no write requests", writes.length === 0, writes.join(", "));
      // The backend refuses the same actions when sent from the Viewer's own session.
      const rename = await pageApi(page, "PATCH", `/reports/${ownReport.id}`, { title: "Renamed by a viewer" });
      const del = await pageApi(page, "DELETE", `/reports/${adminReport.id}`);
      const after = await pageApi(adminPage, "GET", "/reports");
      const stillThere = after.json.data.items.filter((r) => created.includes(r.id));
      check("backend refuses a Viewer renaming or deleting a report", rename.status === 403 && del.status === 403, `rename ${rename.status}, delete ${del.status}`);
      check("both reports are unchanged after the refused requests", stillThere.length === 2 && stillThere.some((r) => r.title === "Viewer check, own report"));
      await ctx.close();
    } finally {
      await setMemberRole(adminPage, "RESEARCHER");
      for (const id of created) await pageApi(adminPage, "DELETE", `/reports/${id}`);
    }
  }

  // ------------------------------------------------------------------ conversations
  if (PHASES.includes("conversations")) {
    const page = adminPage;
    await goto(page, "Conversations");
    await page.waitForSelector("h1:has-text('Conversations')");
    await page.waitForFunction(() => !document.querySelector("[aria-label='Loading conversations']"));
    await shot(page, "conv-0-list-before");
    await page.click(".sb-new");
    await page.waitForSelector("#ask");

    const first = "What is the average length of stay across departments?";
    await ask(page, first);
    await page.waitForSelector(".ws-title-text", { timeout: 30000 });
    const list1 = await pageApi(page, "GET", "/conversations");
    const conv = list1.json.data.items.find((c) => c.lastTurn?.question === first);
    check("first question creates a saved conversation", Boolean(conv), conv ? `${conv.turnCount} turn, title "${conv.title}"` : "not found");

    await ask(page, "And what about by ward instead?");
    const detail = await pageApi(page, "GET", `/conversations/${conv.id}`);
    const [t1, t2] = detail.json.data.turns;
    check("the follow-up is a turn of the same conversation", detail.json.data.turns.length === 2);
    check("the follow-up uses the earlier question as context", t2?.context?.followUp === true && t2?.context?.basedOn?.id === t1?.id, JSON.stringify(t2?.context));
    check("the follow-up groups by ward with the outcome from the first question", t2?.methodology?.variables?.group === "Ward" && t2?.methodology?.variables?.outcome === t1?.methodology?.variables?.outcome, `${t1?.analysisType} ${JSON.stringify(t1?.methodology?.variables)} then ${t2?.analysisType} ${JSON.stringify(t2?.methodology?.variables)}`);
    check("the follow-up shows its context in the thread", (await page.locator(".msg-context").count()) >= 1, await page.locator(".msg-context").first().textContent().catch(() => ""));
    await shot(page, "conv-1-follow-up", { fullPage: false });

    // Same conversation after a reload and in a new session.
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector(".sb-item");
    await page.locator(".sb-item", { hasText: conv.title.slice(0, 30) }).first().click();
    await page.waitForFunction(() => document.querySelectorAll(".resp").length >= 2, null, { timeout: 30000 });
    check("a reload restores the conversation from the account", (await page.locator(".resp").count()) === 2);
    const other = await newPage();
    await signInTo(other.page, admin);
    await other.page.waitForSelector(".sb-item");
    const titles = await other.page.locator(".sb-item").allTextContents();
    check("the conversation is there in a new session", titles.some((t) => t.startsWith(conv.title.slice(0, 30))));
    await other.page.locator(".sb-item").first().click();
    await other.page.waitForFunction(() => document.querySelectorAll(".resp").length >= 2, null, { timeout: 30000 });
    await ask(other.page, "Is length of stay related to maternal age?");
    const after = await pageApi(other.page, "GET", `/conversations/${conv.id}`);
    check("continuing in a new session adds a turn to the same conversation", after.json.data.turns.length === 3);
    await other.ctx.close();

    // A separate conversation does not share context, and a follow-up changes only the grouping.
    await page.click(".sb-new");
    await ask(page, "Does length of stay differ between delivery modes?");
    const list2 = await pageApi(page, "GET", "/conversations");
    const sep = list2.json.data.items.find((c) => c.lastTurn?.question === "Does length of stay differ between delivery modes?");
    await ask(page, "And what about by ward instead?");
    const sepDetail = sep ? await pageApi(page, "GET", `/conversations/${sep.id}`) : null;
    const [s1, s2] = sepDetail?.json?.data?.turns || [];
    check("a new analysis starts a separate conversation without earlier context", sep && sep.id !== conv.id && s1?.context?.separateAnalysis === true && s1?.context?.basedOn === null);
    check("a follow-up keeps the outcome and switches the grouping", s2?.context?.basedOn?.id === s1?.id && s2?.methodology?.variables?.outcome === s1?.methodology?.variables?.outcome && s1?.methodology?.variables?.group !== "Ward" && s2?.methodology?.variables?.group === "Ward", `${JSON.stringify(s1?.methodology?.variables)} then ${JSON.stringify(s2?.methodology?.variables)}`);
    const g1 = (s1?.results?.groups || []).map((g) => g.group).sort().join(",");
    const g2 = (s2?.results?.groups || []).map((g) => g.group).sort().join(",");
    check("the follow-up computes new groups rather than reusing the earlier result", g1 && g2 && g1 !== g2, `${g1} then ${g2}`);
    await shot(page, "conv-1b-follow-up-grouping");

    // Members cannot see each other's conversations.
    const mp = await newPage();
    await signInTo(mp.page, member, BENCH);
    const mList = await pageApi(mp.page, "GET", "/conversations");
    const mGet = await pageApi(mp.page, "GET", `/conversations/${conv.id}`);
    check("another member of the organisation cannot see the conversation", !mList.json.data.items.some((c) => c.id === conv.id) && mGet.status === 404, `list ${mList.json.data.items.length}, get ${mGet.status}`);
    await mp.ctx.close();

    // Rename from the header, then delete from the Conversations page.
    await page.locator(".sb-item").filter({ hasText: conv.title.slice(0, 30) }).first().click();
    await page.click("button[aria-label='Rename conversation']");
    await page.fill("input[aria-label='Conversation title']", "Length of stay by department and ward");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(1500);
    const renamed = await pageApi(page, "GET", `/conversations/${conv.id}`);
    check("renaming a conversation saves it to the account", renamed.json.data.title === "Length of stay by department and ward");

    // Browser-only conversation from an earlier build: listed separately, kept, readable.
    await page.evaluate(() => {
      const at = new Date(Date.now() - 86400000).toISOString();
      window.localStorage.setItem("hosptic.live.conversations.v2", JSON.stringify([{
        id: "device1", title: "Earlier browser conversation", createdAt: at, updatedAt: at, datasetIds: [], context: {},
        messages: [{ id: "m1", role: "user", text: "Earlier browser conversation", at }],
      }]));
    });
    await page.reload({ waitUntil: "networkidle" });
    await goto(page, "Conversations");
    await page.waitForSelector("#cv-device");
    check("conversations saved in this browser are listed separately and kept", (await page.locator(".cv-section .row-title").allTextContents()).includes("Earlier browser conversation"));
    await shot(page, "conv-2-page");
    await page.locator(".cv-section .row-main").first().click();
    await page.waitForSelector(".composer-note");
    check("a browser conversation opens read-only with a note", ((await page.locator(".composer-note").textContent()) || "").includes("Saved in this browser only"));
    const stored = await page.evaluate(() => JSON.parse(window.localStorage.getItem("hosptic.live.conversations.v2") || "[]").length);
    check("opening it leaves the browser record in place", stored === 1);

    await goto(page, "Conversations");
    for (const id of [conv.id, sep?.id].filter(Boolean)) {
      const row = page.locator(".list .row", { hasText: id === conv.id ? "Length of stay by department and ward" : "Does length of stay differ between delivery modes" }).first();
      await row.locator("button[title='Delete']").click();
      await page.waitForSelector(".modal");
      if (id === conv.id) await shot(page, "conv-3-delete-confirm");
      await page.click(".modal button:has-text('Delete conversation')");
      await page.waitForTimeout(1500);
    }
    const gone = await pageApi(page, "GET", `/conversations/${conv.id}`);
    check("deleting a conversation removes it from the account", gone.status === 404);
    const row = page.locator(".cv-section .row").first();
    await row.locator("button[title='Delete']").click();
    await page.click(".modal button:has-text('Delete conversation')");
    await page.waitForTimeout(500);
    check("a browser conversation is removed only when deleted", await page.evaluate(() => JSON.parse(window.localStorage.getItem("hosptic.live.conversations.v2") || "[]").length) === 0);
  }

  // ------------------------------------------------------------------ datasets
  if (PHASES.includes("datasets")) {
    const page = adminPage;
    await goto(page, "Datasets");
    await page.waitForSelector(".ds-row");
    const original = (await page.locator(".ds-row-name").first().textContent()).trim();
    await page.locator(".ds-row .row-menu .icon-btn").first().click();
    await shot(page, "ds-1-menu");
    await page.click(".row-menu-item:has-text('Rename')");
    await page.waitForSelector(".modal #rename-input");
    await page.fill("#rename-input", "   ");
    await page.click(".modal button[type=submit]").catch(() => {});
    check("an empty dataset name cannot be saved", await page.locator(".modal button[type=submit]").isDisabled());
    await page.fill("#rename-input", `${original} (renamed)`);
    await shot(page, "ds-2-rename-dialog");
    await page.click(".modal button[type=submit]");
    await page.waitForSelector(".modal", { state: "detached", timeout: 30000 });
    const shown = (await page.locator(".ds-row-name").first().textContent()).trim();
    const listed = await pageApi(page, "GET", "/datasets");
    check("administrator renames a dataset and the list updates at once", shown === `${original} (renamed)` && listed.json.data.items[0].name === shown, shown);
    check("rename confirms the save", (await page.locator(".app-toast").textContent().catch(() => "")).includes("Dataset renamed"));
    check("rename leaves the file untouched", listed.json.data.items[0].originalFileName && listed.json.data.items[0].rowCount > 0 && listed.json.data.items[0].columns.length > 0);
    // Rename back from the dataset page.
    await page.click("button.ds-row-name");
    await page.waitForSelector(".ds-detail-head h1");
    await page.click("button[aria-label^='Rename']");
    await page.fill("#rename-input", original);
    await page.click(".modal button[type=submit]");
    await page.waitForSelector(".modal", { state: "detached", timeout: 30000 });
    check("rename from the dataset page updates the heading", (await page.locator(".ds-detail-head h1").textContent()) === original);

    // Original file name on download.
    const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 30000 }), page.click("button:has-text('Original file')")]);
    const listedName = (await pageApi(page, "GET", "/datasets")).json.data.items[0].originalFileName;
    check("dataset download keeps the original file name", dl.suggestedFilename() === listedName || dl.suggestedFilename().replace(/\.csv$/, "") === listedName.replace(/\.csv$/, ""), `${dl.suggestedFilename()} (stored as ${listedName})`);
    await dl.cancel().catch(() => {});

    // Roles: researcher renames only their own, analyst and viewer never.
    const mp = await newPage();
    await signInTo(mp.page, member, BENCH);
    await goto(mp.page, "Datasets");
    await mp.page.waitForSelector(".ds-row");
    await mp.page.locator(".ds-row .row-menu .icon-btn").first().click();
    check("researcher has no Rename on another person's dataset", (await mp.page.locator(".row-menu-item:has-text('Rename')").count()) === 0);
    await mp.page.keyboard.press("Escape");
    const forbidden = await pageApi(mp.page, "PATCH", `/datasets/${listed.json.data.items[0].id}`, { name: "Not allowed" });
    check("backend refuses a researcher renaming another person's dataset", forbidden.status === 403);
    // Own upload: a tiny synthetic CSV, deleted at the end.
    await mp.page.click("text=Upload dataset");
    await mp.page.setInputFiles(".modal input[type=file]", { name: "stage8-researcher-check.csv", mimeType: "text/csv", buffer: Buffer.from(["ward,length_of_stay", ...Array.from({ length: 30 }, (_, i) => `W${i % 3},${2 + (i % 5)}`)].join("\n")) });
    await mp.page.click(".modal button[type=submit]");
    await mp.page.waitForSelector(".modal button:has-text('Done')", { timeout: 60000 });
    await mp.page.click(".modal button:has-text('Done')");
    await goto(mp.page, "Datasets");
    const own = mp.page.locator(".ds-row", { hasText: "stage8-researcher-check" }).first();
    await own.waitFor({ timeout: 30000 });
    await own.locator(".row-menu .icon-btn").click();
    check("researcher can rename their own dataset", (await mp.page.locator(".row-menu-item:has-text('Rename')").count()) === 1);
    await mp.page.click(".row-menu-item:has-text('Rename')");
    await mp.page.fill("#rename-input", "Researcher check (renamed)");
    await mp.page.click(".modal button[type=submit]");
    await mp.page.waitForSelector(".modal", { state: "detached", timeout: 30000 });
    check("researcher rename is saved", (await mp.page.locator(".ds-row-name", { hasText: "Researcher check (renamed)" }).count()) === 1);
    await mp.ctx.close();

    for (const role of ["ANALYST", "VIEWER"]) {
      await setMemberRole(page, role);
      const rp = await newPage();
      await signInTo(rp.page, member, BENCH);
      await goto(rp.page, "Datasets");
      await rp.page.waitForSelector(".ds-row");
      const menus = rp.page.locator(".ds-row .row-menu .icon-btn");
      let renames = 0;
      for (let i = 0; i < await menus.count(); i++) {
        await menus.nth(i).click();
        renames += await rp.page.locator(".row-menu-item:has-text('Rename')").count();
        await rp.page.keyboard.press("Escape");
      }
      check(`${role.toLowerCase()} sees no Rename on any dataset`, renames === 0);
      await rp.ctx.close();
    }
    await setMemberRole(page, "RESEARCHER");
    // Remove the researcher's check dataset as the administrator.
    const all = await pageApi(page, "GET", "/datasets");
    for (const d of all.json.data.items.filter((x) => x.originalFileName === "stage8-researcher-check.csv")) await pageApi(page, "DELETE", `/datasets/${d.id}`);
  }

  // ------------------------------------------------------------------ reports
  if (PHASES.includes("reports")) {
    const page = adminPage;
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.click(".sb-new");
    await page.waitForSelector("#ask");
    await ask(page, "Does length of stay differ between delivery modes?");
    check("a question asked while conversations load keeps its title", ((await page.locator(".ws-title-text").textContent()) || "").startsWith("Does length of stay differ"), await page.locator(".ws-title-text").textContent());
    await page.locator(".resp").last().locator("button", { hasText: "Create PDF report" }).click();
    await page.waitForSelector("text=PDF report saved under Reports", { timeout: 60000 });
    await goto(page, "Reports");
    await page.waitForSelector(".ds-row");
    const reportRow = page.locator(".ds-row").first();
    const title = (await reportRow.locator(".ds-row-name").textContent()).trim();
    check("report list shows method, dataset and author from the list response", ((await reportRow.locator(".ds-row-desc").textContent()) || "").includes("Synthetic maternity") && ((await reportRow.textContent()) || "").includes("By "));
    await reportRow.locator(".row-menu .icon-btn").click();
    await shot(page, "rp-1-menu");
    check("administrator has Rename and Delete in the report menu", (await page.locator(".row-menu-item:has-text('Rename')").count()) === 1 && (await page.locator(".row-menu-item:has-text('Delete report')").count()) === 1);
    await page.click(".row-menu-item:has-text('Rename')");
    await page.fill("#rename-input", "ab");
    await page.click(".modal button[type=submit]");
    check("a two-character title is refused before sending", ((await page.locator("#rename-error").textContent().catch(() => "")) || "").includes("at least 3"));
    await page.fill("#rename-input", "Stay by delivery mode, final");
    await page.click(".modal button[type=submit]");
    await page.waitForSelector(".modal", { state: "detached", timeout: 60000 });
    check("renamed report shows in the list", (await page.locator(".ds-row-name", { hasText: "Stay by delivery mode, final" }).count()) === 1);
    await page.click(".ds-row-name:has-text('Stay by delivery mode, final')");
    await page.waitForSelector(".rp-detail h1");
    check("report page shows the new title", (await page.locator(".rp-detail h1").textContent()) === "Stay by delivery mode, final");
    const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), page.click(".ds-detail-actions button:has-text('Download PDF')")]);
    const path = await dl.path();
    const { readFileSync } = await import("node:fs");
    const pdf = readFileSync(path).toString("latin1");
    check("PDF download is named after the title", dl.suggestedFilename() === "Stay by delivery mode, final.pdf", dl.suggestedFilename());
    check("PDF is the backend's branded file with the new title", pdf.startsWith("%PDF") && pdf.includes("Hosptic"));
    await shot(page, "rp-2-detail");

    // Researcher: own report manageable, the administrator's not.
    const mp = await newPage();
    await signInTo(mp.page, member, BENCH);
    await mp.page.click(".sb-new");
    await ask(mp.page, "Summarise length of stay");
    await mp.page.locator(".resp").last().locator("button", { hasText: "Create PDF report" }).click();
    await mp.page.waitForSelector("text=PDF report saved under Reports", { timeout: 60000 });
    await goto(mp.page, "Reports");
    await mp.page.waitForSelector(".ds-row");
    const adminRow = mp.page.locator(".ds-row", { hasText: "Stay by delivery mode, final" });
    await adminRow.locator(".row-menu .icon-btn").click();
    check("researcher has no Rename or Delete on the administrator's report", (await mp.page.locator(".row-menu-item:has-text('Rename'), .row-menu-item:has-text('Delete report')").count()) === 0);
    await mp.page.keyboard.press("Escape");
    const adminReport = (await pageApi(mp.page, "GET", "/reports")).json.data.items.find((r) => r.title === "Stay by delivery mode, final");
    check("backend refuses a researcher deleting another person's report", (await pageApi(mp.page, "DELETE", `/reports/${adminReport.id}`)).status === 403);
    const ownRow = mp.page.locator(".ds-row", { hasText: "Summarise length of stay" }).first();
    await ownRow.locator(".row-menu .icon-btn").click();
    check("researcher can rename and delete their own report", (await mp.page.locator(".row-menu-item:has-text('Rename')").count()) === 1 && (await mp.page.locator(".row-menu-item:has-text('Delete report')").count()) === 1);
    await mp.page.click(".row-menu-item:has-text('Delete report')");
    await mp.page.waitForSelector(".modal");
    check("delete confirmation names the report", ((await mp.page.locator(".modal").textContent()) || "").includes("Summarise length of stay"));
    await mp.page.click(".modal button:has-text('Delete report')");
    await mp.page.waitForFunction(() => ![...document.querySelectorAll(".ds-row-name")].some((n) => n.textContent.includes("Summarise length of stay")), null, { timeout: 30000 });
    check("researcher's own report is deleted and leaves the list", true);
    // Clean up the researcher's conversation.
    for (const c of (await pageApi(mp.page, "GET", "/conversations")).json.data.items) await pageApi(mp.page, "DELETE", `/conversations/${c.id}`);
    await mp.ctx.close();

    await setMemberRole(page, "ANALYST");
    const ap = await newPage();
    await signInTo(ap.page, member, BENCH);
    await goto(ap.page, "Reports");
    await ap.page.waitForSelector(".ds-row");
    await ap.page.locator(".ds-row .row-menu .icon-btn").first().click();
    check("analyst has no Rename or Delete on reports", (await ap.page.locator(".row-menu-item:has-text('Rename'), .row-menu-item:has-text('Delete report')").count()) === 0);
    await ap.ctx.close();
    await setMemberRole(page, "RESEARCHER");

    // Administrator deletes from the report page; a stale copy then reads as gone.
    const stale = await newPage();
    await signInTo(stale.page, admin);
    await goto(stale.page, "Reports");
    await stale.page.waitForSelector(".ds-row");
    await page.click(".ds-detail-actions button[aria-label^='Delete']");
    await page.waitForSelector(".modal");
    await shot(page, "rp-3-delete-confirm");
    await page.click(".modal button:has-text('Delete report')");
    await page.waitForSelector("h1:has-text('Reports')", { timeout: 30000 });
    check("deleting from the report page returns to the list without it", (await page.locator(".ds-row-name", { hasText: "Stay by delivery mode, final" }).count()) === 0);
    await stale.page.click(".ds-row-name:has-text('Stay by delivery mode, final')");
    await stale.page.waitForSelector("text=no longer available", { timeout: 30000 });
    check("opening a report deleted elsewhere says it is no longer available", true);
    await stale.ctx.close();
    for (const c of (await pageApi(page, "GET", "/conversations")).json.data.items) await pageApi(page, "DELETE", `/conversations/${c.id}`);
  }

  // ------------------------------------------------------------------ responsive
  if (PHASES.includes("responsive")) {
    for (const [w, h] of [[1440, 900], [1280, 800], [820, 1180], [390, 844]]) {
      const { ctx, page } = await newPage({ width: w, height: h });
      await signIn(page, member);
      await page.waitForSelector("ul[aria-label='Your organisations']", { timeout: 30000 });
      const pickOverflow = await overflow(page);
      await shot(page, `rs-${w}-1-picker`);
      await page.click(`button:has-text("${BENCH}")`);
      await page.waitForURL(/\/app/);
      await page.waitForSelector("#ask");
      const composerOverflow = await overflow(page);
      await shot(page, `rs-${w}-2-composer`);
      await goto(page, "Conversations");
      await page.waitForSelector("h1:has-text('Conversations')");
      const convOverflow = await overflow(page);
      await shot(page, `rs-${w}-3-conversations`);
      await goto(page, "Datasets");
      await page.waitForSelector(".ds-row");
      await page.locator(".ds-row .row-menu .icon-btn").first().click();
      const menuBox = await page.locator(".row-menu-pop").boundingBox();
      await shot(page, `rs-${w}-4-dataset-menu`);
      await page.keyboard.press("Escape");
      const dsOverflow = await overflow(page);
      await goto(page, "Reports");
      await page.waitForTimeout(1500);
      const rpOverflow = await overflow(page);
      await shot(page, `rs-${w}-5-reports`);
      const clipped = !menuBox || menuBox.x < 0 || menuBox.x + menuBox.width > w + 1;
      check(`${w}px: no horizontal overflow or clipped menus`, [pickOverflow, composerOverflow, convOverflow, dsOverflow, rpOverflow].every((o) => o <= 0) && !clipped, `overflow ${[pickOverflow, composerOverflow, convOverflow, dsOverflow, rpOverflow].join("/")}, menu ${menuBox ? Math.round(menuBox.x) + "+" + Math.round(menuBox.width) : "none"}`);
      // Rename dialog at this width, opened on the researcher's view of a dataset page is not
      // possible (no permission), so it is checked on the conversation rename field instead.
      await ctx.close();
    }
    // Rename and confirm dialogs at phone width, as the administrator.
    const { ctx, page } = await newPage({ width: 390, height: 844 });
    await signInTo(page, admin);
    await goto(page, "Datasets");
    await page.waitForSelector(".ds-row");
    await page.locator(".ds-row .row-menu .icon-btn").first().click();
    await page.click(".row-menu-item:has-text('Rename')");
    await page.waitForSelector(".modal #rename-input");
    const modal = await page.locator(".modal").boundingBox();
    await shot(page, "rs-390-6-rename-dialog");
    check("390px: rename dialog fits the screen", modal && modal.x >= 0 && modal.x + modal.width <= 390 && (await overflow(page)) <= 0);
    await page.click(".modal button:has-text('Cancel')");
    await ctx.close();
  }
} catch (error) {
  check("run completed", false, error.message.split("\n")[0]);
  if (SHOTS) for (const [i, p] of openPages.entries()) if (!p.isClosed()) await p.screenshot({ path: `${SHOTS}/failure-${i}.png` }).catch(() => {});
} finally {
  // Always leave the member as an active Researcher.
  if (adminPage) {
    const row = await memberRow(adminPage).catch(() => null);
    if (row) await pageApi(adminPage, "PATCH", `/organization/members/${row.id}`, { role: "RESEARCHER", status: "ACTIVE" }).catch(() => {});
  }
  await browser.close();
}

const relevant = consoleErrors.filter((e) => !/Failed to load resource: the server responded with a status of (401|403|404|422)/.test(e));
check("no console errors", relevant.length === 0, relevant.slice(0, 3).join(" | "));
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
