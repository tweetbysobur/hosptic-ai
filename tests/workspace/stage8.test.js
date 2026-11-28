// Stage 8 frontend integration: organisation memberships, saved conversations, rename and delete,
// richer list responses and download names. Network calls are scripted; nothing reaches a server.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createApiClient, fileNameFromDisposition } from "../../lib/api/client.js";
import { membershipsFrom, sessionFromMe, canManageReport, canRenameDataset, permissionsFor } from "../../lib/auth/session.js";
import { liveAdapter } from "../../lib/workspace/live-adapter.js";
import { conversationMessages, toConversationEntry, toReportEntry } from "../../lib/workspace/live-mapping.js";
import { validateName } from "../../lib/workspace/names.js";

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const ok = (data) => json(200, { success: true, data });

function harness(script) {
  const calls = [];
  const queue = [...script];
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : undefined });
    return queue.shift();
  };
  return { client: createApiClient({ fetchImpl, readCookie: () => "csrf", timeoutMs: 5000 }), calls };
}

// The adapter uses the shared client, which calls the global fetch. Each test scripts it by path.
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
function routeFetch(routes) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push(`${init.method} ${url}`);
    const key = Object.keys(routes).find((k) => `${init.method} ${url}`.startsWith(k));
    if (!key) return json(404, { success: false, error: { code: "NOT_FOUND", message: "Not found" } });
    const value = routes[key];
    return typeof value === "function" ? value(url, init) : ok(value);
  };
  return calls;
}

// ---------------------------------------------------------------------------- memberships

test("memberships keep only entries with an id and a known role, once each", () => {
  const list = membershipsFrom({
    memberships: [
      { id: "o1", name: "Ogun General", slug: "ogun", role: "ANALYST" },
      { id: "o1", name: "Duplicate", role: "ANALYST" },
      { id: "o2", name: "Clinic", role: "SUPERUSER" },
      { name: "No id", role: "VIEWER" },
      { id: "o3", role: "VIEWER" },
    ],
  });
  assert.deepEqual(list.map((m) => [m.id, m.role]), [["o1", "ANALYST"], ["o3", "VIEWER"]]);
  assert.equal(list[1].name, "Organisation");
  assert.deepEqual(membershipsFrom({}), []);
  assert.deepEqual(membershipsFrom(null), []);
});

test("the session carries the memberships for the organisation picker", () => {
  const s = sessionFromMe({
    user: { id: "u1" }, organization: { id: "o1" }, role: "RESEARCHER",
    memberships: [{ id: "o1", name: "A", role: "RESEARCHER" }, { id: "o2", name: "B", role: "VIEWER" }],
  });
  assert.equal(s.memberships.length, 2);
});

test("login sends organizationId only when one is chosen", async () => {
  const { client, calls } = harness([ok({}), ok({})]);
  await client.auth.login({ email: "a@b.org", password: "pw" });
  await client.auth.login({ email: "a@b.org", password: "pw", organizationId: "o2" });
  assert.deepEqual(calls[0].body, { email: "a@b.org", password: "pw" });
  assert.deepEqual(calls[1].body, { email: "a@b.org", password: "pw", organizationId: "o2" });
});

// ---------------------------------------------------------------------------- permissions

test("report rename and delete: administrators any, researchers their own, others none", () => {
  const report = { generatedById: "u1" };
  assert.equal(canManageReport({ role: "ORGANIZATION_ADMIN", user: { id: "u9" } }, report), true);
  assert.equal(canManageReport({ role: "RESEARCHER", user: { id: "u1" } }, report), true);
  assert.equal(canManageReport({ role: "RESEARCHER", user: { id: "u2" } }, report), false);
  assert.equal(canManageReport({ role: "RESEARCHER", user: { id: "u1" } }, {}), false);
  assert.equal(canManageReport({ role: "ANALYST", user: { id: "u1" } }, report), false);
  assert.equal(canManageReport({ role: "VIEWER", user: { id: "u1" } }, report), false);
});

test("dataset rename follows the dataset delete rule", () => {
  const d = { uploadedById: "u1" };
  assert.equal(canRenameDataset({ role: "ORGANIZATION_ADMIN", user: { id: "u9" } }, d), true);
  assert.equal(canRenameDataset({ role: "RESEARCHER", user: { id: "u1" } }, d), true);
  assert.equal(canRenameDataset({ role: "RESEARCHER", user: { id: "u2" } }, d), false);
  assert.equal(canRenameDataset({ role: "ANALYST", user: { id: "u1" } }, d), false);
});

test("viewers have no saved conversations, every analysing role does", () => {
  assert.equal(permissionsFor("VIEWER").conversations, false);
  for (const role of ["ORGANIZATION_ADMIN", "RESEARCHER", "ANALYST"]) assert.equal(permissionsFor(role).conversations, true);
});

// ---------------------------------------------------------------------------- client paths

test("Stage 7 endpoints use the contract paths and methods", async () => {
  const { client, calls } = harness(Array.from({ length: 10 }, () => ok({})));
  await client.conversations.create({ datasetId: "d1" });
  await client.conversations.list();
  await client.conversations.get("c1");
  await client.conversations.rename("c1", "New title");
  await client.conversations.remove("c1");
  await client.datasets.update("d1", { name: "Ward stays" });
  await client.reports.update("r1", { title: "Final report" });
  await client.reports.remove("r1");
  await client.analysis.create({ datasetId: "d1", question: "Does stay differ by ward?", conversationId: "c1" });
  await client.analysis.create({ datasetId: "d1", question: "Does stay differ by ward?" });
  assert.deepEqual(calls.map((c) => `${c.method} ${c.url.replace(/\?.*$/, "")}`), [
    "POST /api/v1/conversations",
    "GET /api/v1/conversations",
    "GET /api/v1/conversations/c1",
    "PATCH /api/v1/conversations/c1",
    "DELETE /api/v1/conversations/c1",
    "PATCH /api/v1/datasets/d1",
    "PATCH /api/v1/reports/r1",
    "DELETE /api/v1/reports/r1",
    "POST /api/v1/analysis",
    "POST /api/v1/analysis",
  ]);
  assert.deepEqual(calls[3].body, { title: "New title" });
  assert.deepEqual(calls[5].body, { name: "Ward stays" });
  assert.deepEqual(calls[6].body, { title: "Final report" });
  assert.equal(calls[8].body.conversationId, "c1");
  assert.equal("conversationId" in calls[9].body, false);
});

test("download names prefer the UTF-8 form of Content-Disposition", () => {
  assert.equal(fileNameFromDisposition(`attachment; filename="Ward stays (final).pdf"; filename*=UTF-8''Ward%20stays%20%C3%A9t%C3%A9.pdf`), "Ward stays été.pdf");
  assert.equal(fileNameFromDisposition(`attachment; filename="Stay by delivery mode, final.pdf"`), "Stay by delivery mode, final.pdf");
  assert.equal(fileNameFromDisposition("attachment; filename=plain.pdf"), "plain.pdf");
  assert.equal(fileNameFromDisposition(""), null);
});

// ---------------------------------------------------------------------------- lists

const listDataset = {
  id: "d1", name: "Maternity", status: "READY", rowCount: 300, columnCount: 2, fileType: "CSV", fileSize: 10, createdAt: "2026-11-01T00:00:00Z",
  uploadedById: "u1", uploadedBy: { id: "u1", fullName: "Ada" }, originalFileName: "maternity.csv",
  columns: [
    { name: "Ward", position: 0, inferredType: "CATEGORICAL", missingCount: 0, uniqueCount: 3, isSensitive: false },
    { name: "Stay", position: 1, inferredType: "NUMERIC", missingCount: 2, uniqueCount: 40, isSensitive: false },
  ],
  qualitySummary: { level: "info", counts: { critical: 0, warning: 0, info: 1 }, issueCount: 1, duplicateRows: 0, malformedRows: 0 },
};

test("the dataset list needs one request when it carries columns and quality", async () => {
  const calls = routeFetch({ "GET /api/v1/datasets?": { items: [listDataset], meta: { totalPages: 1 } } });
  const [d] = await liveAdapter.listDatasets();
  assert.deepEqual(calls, ["GET /api/v1/datasets?page=1&pageSize=100"]);
  assert.deepEqual(d.variables.map((v) => v.label), ["Ward", "Stay"]);
  assert.equal(d.qualitySummary.level, "info");
  assert.equal(d.uploadedById, "u1");
  assert.ok(d.starters.length > 0);
});

test("datasets without list details still fall back to the detail and quality requests", async () => {
  const { columns, qualitySummary: _q, ...bare } = listDataset;
  const calls = routeFetch({
    "GET /api/v1/datasets?": { items: [bare], meta: { totalPages: 1 } },
    "GET /api/v1/datasets/d1/quality": { issues: [{ severity: "warning" }] },
    "GET /api/v1/datasets/d1": { ...bare, columns },
  });
  const [d] = await liveAdapter.listDatasets();
  assert.equal(calls.length, 3);
  assert.equal(d.variables.length, 2);
  assert.equal(d.qualitySummary.level, "warning");
});

const listReport = {
  id: "r1", analysisId: "a1", title: "Stay by ward", status: "READY", generatedById: "u1", createdAt: "2026-11-02T00:00:00Z", updatedAt: "2026-11-02T00:00:00Z",
  fileName: "Stay by ward.pdf", generatedBy: { id: "u1", fullName: "Ada" },
  analysis: { id: "a1", question: "Does stay differ by ward?", method: "One-way ANOVA", status: "COMPLETED", conversationId: "c1" },
  dataset: { id: "d1", name: "Maternity", available: true },
};

test("the report list needs no per-report analysis request", async () => {
  const calls = routeFetch({ "GET /api/v1/reports?": { items: [listReport], meta: { totalPages: 1 } } });
  const [r] = await liveAdapter.listReports();
  assert.deepEqual(calls, ["GET /api/v1/reports?page=1&pageSize=100"]);
  assert.equal(r.question, "Does stay differ by ward?");
  assert.equal(r.method, "One-way ANOVA");
  assert.equal(r.datasetId, "d1");
  assert.equal(r.datasetName, "Maternity");
  assert.equal(r.generatedBy, "Ada");
  assert.equal(r.generatedById, "u1");
  assert.equal(r.conversationId, "c1");
  assert.equal(r.fileName, "Stay by ward.pdf");
});

test("a report entry without analysis details still reads its analysis", async () => {
  const { analysis, dataset, ...bare } = listReport;
  const calls = routeFetch({
    "GET /api/v1/reports?": { items: [bare], meta: { totalPages: 1 } },
    "GET /api/v1/analysis/a1": { id: "a1", question: "Q?", datasetId: "d1", methodology: { name: "ANOVA" } },
  });
  const [r] = await liveAdapter.listReports();
  assert.equal(calls.length, 2);
  assert.equal(r.question, "Q?");
  assert.equal(r.datasetId, "d1");
});

test("a deleted report reads as missing, with a report message", async () => {
  routeFetch({});
  await assert.rejects(liveAdapter.deleteReport("r1"), (e) => e.kind === "missing" && /report/.test(e.message));
});

// ---------------------------------------------------------------------------- conversations

test("conversation entries use the saved title, or the last question before one is set", () => {
  assert.equal(toConversationEntry({ id: "c1", title: "Stay by ward", datasetId: "d1" }).title, "Stay by ward");
  assert.equal(toConversationEntry({ id: "c1", title: null, lastTurn: { question: "Q?" } }).title, "Q?");
  assert.equal(toConversationEntry({ id: "c1", title: null }).title, "New analysis");
  assert.equal(toConversationEntry({ id: "c1", dataset: { id: "d1", name: "D", available: false } }).dataset.available, false);
});

test("saved turns become questions and answers, with failed turns kept as notes", () => {
  const detail = {
    datasetId: "d1",
    dataset: { id: "d1", name: "Maternity" },
    turns: [
      { id: "a1", status: "COMPLETED", question: "Summarise Stay", analysisType: "DESCRIPTIVE", context: { followUp: false, basedOn: null, separateAnalysis: true }, methodology: { variables: { outcome: "Stay" } }, results: { summary: { mean: 4, median: 4, sampleSize: 300 } } },
      { id: "a2", status: "FAILED", question: "And by colour?", errorMessage: "No column matches colour" },
      { id: "a3", status: "COMPLETED", question: "And by ward instead?", analysisType: "DESCRIPTIVE", context: { followUp: true, basedOn: { id: "a1", question: "Summarise Stay" }, separateAnalysis: false }, methodology: { variables: { outcome: "Stay" } }, results: { summary: { mean: 4, median: 4, sampleSize: 300 } } },
    ],
  };
  const m = conversationMessages(detail);
  assert.deepEqual(m.map((x) => x.role), ["user", "assistant", "user", "assistant", "user", "assistant"]);
  assert.equal(m[1].response.analysisId, "a1");
  assert.equal(m[1].response.dataset.name, "Maternity");
  assert.equal(m[3].failed, "No column matches colour");
  assert.equal(m[4].context.followUp, true);
  assert.equal(m[4].context.basedOn.question, "Summarise Stay");
  assert.deepEqual(conversationMessages({}), []);
});

test("an analysis inside a conversation sends its id and returns the turn context", async () => {
  let sent = null;
  routeFetch({
    "POST /api/v1/analysis": (url, init) => {
      sent = JSON.parse(init.body);
      return ok({ id: "a2", status: "COMPLETED", question: sent.question, analysisType: "DESCRIPTIVE", datasetId: "d1", context: { followUp: true, basedOn: { id: "a1", question: "Q1" } }, methodology: { variables: { outcome: "Stay" } }, results: { summary: { mean: 1, median: 1, sampleSize: 3 } } });
    },
  });
  const r = await liveAdapter.analyze({ message: "And by ward instead?", datasetIds: ["d1"], history: [], datasets: [], conversationId: "c1" });
  assert.equal(sent.conversationId, "c1");
  assert.equal(r.turnContext.followUp, true);
});

test("a conversation about another dataset reads as an invalid request", async () => {
  routeFetch({ "POST /api/v1/analysis": () => json(422, { success: false, error: { code: "UNPROCESSABLE", message: "This conversation is about a different dataset. Start a new conversation for this dataset." } }) });
  await assert.rejects(liveAdapter.analyze({ message: "Does stay differ?", datasetIds: ["d2"], history: [], conversationId: "c1" }), (e) => e.kind === "invalid" && /different dataset/.test(e.message));
});

test("report requests are recognised before a conversation is created", () => {
  assert.equal(liveAdapter.isReportRequest("Make a PDF report of this"), true);
  assert.equal(liveAdapter.isReportRequest("Does stay differ by ward?"), false);
});

test("report entries keep the dataset name for deleted or unlisted datasets", () => {
  const r = toReportEntry({ ...listReport, dataset: { id: "d1", name: "Old", available: false } });
  assert.equal(r.datasetAvailable, false);
  assert.equal(r.datasetName, "Old");
});

// ---------------------------------------------------------------------------- names

test("rename names are trimmed, bounded and free of control characters", () => {
  assert.equal(validateName("  Ward stays  "), null);
  assert.match(validateName("   "), /Enter a name/);
  assert.match(validateName("ab", { min: 3, noun: "title" }), /at least 3/);
  assert.match(validateName("x".repeat(161)), /160 characters or fewer/);
  assert.match(validateName("line\nbreak"), /hidden characters/);
});

// ---------------------------------------------------------------------------- Stage 9 home

test("home reads the newest analyses and the organisation total in one request", async () => {
  const calls = routeFetch({
    "GET /api/v1/analysis?": { items: [{ id: "a1", question: "Q?", status: "COMPLETED", datasetId: "d1", userId: "u1", conversationId: "c1", methodology: { name: "One-way ANOVA" }, results: { big: true }, createdAt: "2026-11-28T00:00:00Z" }], meta: { total: 79 } },
  });
  const r = await liveAdapter.recentAnalyses(5);
  assert.deepEqual(calls, ["GET /api/v1/analysis?page=1&pageSize=5"]);
  assert.equal(r.total, 79);
  assert.deepEqual(r.items[0], { id: "a1", question: "Q?", status: "COMPLETED", datasetId: "d1", userId: "u1", conversationId: "c1", method: "One-way ANOVA", createdAt: "2026-11-28T00:00:00Z" });
});
