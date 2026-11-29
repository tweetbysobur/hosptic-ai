// Stage 11.2: analysis privacy. Analyses in a conversation (and in a personal workspace) are private
// to their creator, administrators included; standalone analyses are organisation-wide; reports are
// organisation-wide and do not open up the analysis they were made from.
const { app, request, registerOrg, registerUser, inviteAs, uploadCsv, fakeAi, PASSWORD, disconnectPrisma } = require("./helpers");
const { setZaiClientForTesting } = require("../../src/ai/zai.client");
const { withTenant } = require("../../src/db/tenant");
const { getPrisma } = require("../../src/db/prisma");

const TTEST = { intent: { analysisType: "INDEPENDENT_T_TEST", variables: { outcome: "Days", group: "Ward" }, rationale: "Two wards" }, interpretation: "Ward B stays were longer than ward A stays. The difference is statistically significant. Welch's test was used." };
const bearer = (t) => ({ Authorization: `Bearer ${t}` });
afterAll(async () => { setZaiClientForTesting(null); await disconnectPrisma(); });

async function member(admin, organizationId, role) {
  const u = await registerUser(role);
  await inviteAs(admin.token, u.email, role);
  const res = await request(app).post("/api/v1/auth/login").send({ email: u.email, password: PASSWORD, organizationId });
  return { ...u, token: res.body.data.accessToken };
}
const ask = async (token, datasetId, conversationId) => (await request(app).post("/api/v1/analysis").set(bearer(token)).send({ datasetId, question: "Do days differ by ward?", ...(conversationId ? { conversationId } : {}) })).body.data;
const newConversation = async (token, datasetId) => (await request(app).post("/api/v1/conversations").set(bearer(token)).send({ datasetId })).body.data;
const listIds = async (token) => (await request(app).get("/api/v1/analysis?pageSize=100").set(bearer(token))).body.data.items.map((a) => a.id);

let admin; let researcher; let other; let analyst; let viewer; let outsider; let ds;
let privateA; let standalone; let conv;

beforeAll(async () => {
  setZaiClientForTesting(fakeAi(TTEST));
  admin = await registerOrg("Vis");
  researcher = await member(admin, admin.organizationId, "RESEARCHER");
  other = await member(admin, admin.organizationId, "RESEARCHER");
  analyst = await member(admin, admin.organizationId, "ANALYST");
  viewer = await member(admin, admin.organizationId, "VIEWER");
  outsider = await registerOrg("Outside");
  ds = (await uploadCsv(admin.token)).body.data;
  conv = await newConversation(researcher.token, ds.id);
  privateA = await ask(researcher.token, ds.id, conv.id);
  standalone = await ask(researcher.token, ds.id);
});

describe("visibility is set by the backend", () => {
  test("conversation turns are PRIVATE, standalone analyses ORGANIZATION", async () => {
    const rows = await withTenant(admin.organizationId, (tx) => tx.analysis.findMany({ where: { id: { in: [privateA.id, standalone.id] } }, select: { id: true, visibility: true } }), researcher.userId);
    const v = Object.fromEntries(rows.map((r) => [r.id, r.visibility]));
    expect(v[privateA.id]).toBe("PRIVATE");
    expect(v[standalone.id]).toBe("ORGANIZATION");
  });

  test("a client cannot choose visibility", async () => {
    const res = await request(app).post("/api/v1/analysis").set(bearer(researcher.token)).send({ datasetId: ds.id, question: "Do days differ by ward?", visibility: "ORGANIZATION", conversationId: conv.id });
    expect(res.status).toBe(400);
  });
});

describe("A. private analysis in a conversation", () => {
  test("the creator can read it, in detail, in the list and in the conversation", async () => {
    expect((await request(app).get(`/api/v1/analysis/${privateA.id}`).set(bearer(researcher.token))).status).toBe(200);
    expect(await listIds(researcher.token)).toContain(privateA.id);
  });

  test.each([["another researcher", () => other], ["an analyst", () => analyst], ["a viewer", () => viewer], ["an administrator", () => admin], ["another organisation", () => outsider]])("%s gets 404 and does not see it listed", async (_, who) => {
    const u = who();
    const res = await request(app).get(`/api/v1/analysis/${privateA.id}`).set(bearer(u.token));
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain("Do days differ");
    expect(await listIds(u.token)).not.toContain(privateA.id);
    const filtered = await request(app).get(`/api/v1/analysis?datasetId=${ds.id}&pageSize=100`).set(bearer(u.token));
    expect((filtered.body.data?.items || []).map((a) => a.id)).not.toContain(privateA.id);
  });

  test("nobody else can retry it or make a report from it", async () => {
    await withTenant(admin.organizationId, (tx) => tx.$executeRaw`UPDATE "Analysis" SET status = 'FAILED' WHERE id = ${privateA.id}::uuid`, researcher.userId);
    for (const u of [admin, other]) {
      expect((await request(app).post(`/api/v1/analysis/${privateA.id}/retry`).set(bearer(u.token))).status).toBe(404);
      expect((await request(app).post("/api/v1/reports").set(bearer(u.token)).send({ analysisId: privateA.id })).status).toBe(404);
    }
    const retried = await request(app).post(`/api/v1/analysis/${privateA.id}/retry`).set(bearer(researcher.token));
    expect(retried.body.data.status).toBe("COMPLETED");
  });

  test("the totals another member sees do not count it", async () => {
    const mine = (await request(app).get("/api/v1/analysis?pageSize=1").set(bearer(researcher.token))).body.data.meta.total;
    const theirs = (await request(app).get("/api/v1/analysis?pageSize=1").set(bearer(admin.token))).body.data.meta.total;
    expect(mine - theirs).toBe(1);
  });
});

describe("B. after the conversation is deleted", () => {
  test("the analysis stays PRIVATE: the creator keeps it, nobody else gains it", async () => {
    const c = await newConversation(researcher.token, ds.id);
    const a = await ask(researcher.token, ds.id, c.id);
    expect((await request(app).delete(`/api/v1/conversations/${c.id}`).set(bearer(researcher.token))).status).toBe(200);
    const row = await withTenant(admin.organizationId, (tx) => tx.analysis.findFirst({ where: { id: a.id }, select: { conversationId: true, visibility: true } }), researcher.userId);
    expect(row).toEqual({ conversationId: null, visibility: "PRIVATE" });
    expect((await request(app).get(`/api/v1/analysis/${a.id}`).set(bearer(researcher.token))).status).toBe(200);
    expect((await request(app).get(`/api/v1/analysis/${a.id}`).set(bearer(admin.token))).status).toBe(404);
    expect(await listIds(admin.token)).not.toContain(a.id);
  });
});

describe("C. a report made from a private analysis", () => {
  let a; let report;
  beforeAll(async () => {
    const c = await newConversation(researcher.token, ds.id);
    a = await ask(researcher.token, ds.id, c.id);
    report = (await request(app).post("/api/v1/reports").set(bearer(researcher.token)).send({ analysisId: a.id, title: "Shared finding" })).body.data;
  });

  test("the report is shared with every member and downloads for them", async () => {
    for (const u of [admin, other, analyst, viewer]) {
      const got = await request(app).get(`/api/v1/reports/${report.id}`).set(bearer(u.token));
      expect(got.status).toBe(200);
      expect(got.body.data.title).toBe("Shared finding");
      expect(got.body.data.generatedBy.id).toBe(researcher.userId);
      expect(got.body.data.dataset.id).toBe(ds.id);
      const pdf = await request(app).get(`/api/v1/reports/${report.id}/download`).set(bearer(u.token));
      expect(pdf.status).toBe(200);
      expect(pdf.headers["content-type"]).toMatch(/pdf/);
    }
    expect((await request(app).get(`/api/v1/reports/${report.id}`).set(bearer(outsider.token))).status).toBe(404);
  });

  test("the analysis itself stays private, and the conversation is not revealed", async () => {
    expect((await request(app).get(`/api/v1/analysis/${a.id}`).set(bearer(admin.token))).status).toBe(404);
    const seen = await request(app).get(`/api/v1/reports/${report.id}`).set(bearer(admin.token));
    expect(seen.body.data.analysis.conversationId).toBeNull();
    const own = await request(app).get(`/api/v1/reports/${report.id}`).set(bearer(researcher.token));
    expect(own.body.data.analysis.conversationId).toBeTruthy();
    const list = await request(app).get("/api/v1/reports").set(bearer(other.token));
    expect(list.body.data.items.find((r) => r.id === report.id).analysis.conversationId).toBeNull();
  });

  test("an administrator can still rename it (the PDF is rendered again)", async () => {
    const res = await request(app).patch(`/api/v1/reports/${report.id}`).set(bearer(admin.token)).send({ title: "Shared finding, final" });
    expect(res.status).toBe(200);
    expect((await request(app).get(`/api/v1/analysis/${a.id}`).set(bearer(admin.token))).status).toBe(404);
  });
});

describe("D and E. organisation-wide analyses", () => {
  test("every member of the organisation reads it, other organisations do not", async () => {
    for (const u of [admin, other, analyst, viewer]) expect((await request(app).get(`/api/v1/analysis/${standalone.id}`).set(bearer(u.token))).status).toBe(200);
    expect((await request(app).get(`/api/v1/analysis/${standalone.id}`).set(bearer(outsider.token))).status).toBe(404);
  });

  test("with a report it stays organisation-wide, and role rules still apply to reports", async () => {
    const rep = await request(app).post("/api/v1/reports").set(bearer(other.token)).send({ analysisId: standalone.id });
    expect(rep.status).toBe(201);
    expect((await request(app).get(`/api/v1/analysis/${standalone.id}`).set(bearer(viewer.token))).status).toBe(200);
    expect((await request(app).post("/api/v1/reports").set(bearer(analyst.token)).send({ analysisId: standalone.id })).status).toBe(403);
  });
});

describe("F. after the dataset is deleted", () => {
  test("visibility is unchanged and analyses stay readable as before", async () => {
    const own = await uploadCsv(researcher.token, undefined, "Short-lived");
    const c = await newConversation(researcher.token, own.body.data.id);
    const p = await ask(researcher.token, own.body.data.id, c.id);
    const o = await ask(researcher.token, own.body.data.id);
    expect((await request(app).delete(`/api/v1/datasets/${own.body.data.id}`).set(bearer(researcher.token))).status).toBe(200);
    expect((await request(app).get(`/api/v1/analysis/${p.id}`).set(bearer(researcher.token))).status).toBe(200);
    expect((await request(app).get(`/api/v1/analysis/${p.id}`).set(bearer(admin.token))).status).toBe(404);
    expect((await request(app).get(`/api/v1/analysis/${o.id}`).set(bearer(admin.token))).status).toBe(200);
  });
});

describe("G and H. other organisations and administrators", () => {
  test("an analysis from another organisation is a 404, whatever its visibility", async () => {
    const theirs = await ask(outsider.token, (await uploadCsv(outsider.token)).body.data.id);
    for (const u of [admin, researcher]) expect((await request(app).get(`/api/v1/analysis/${theirs.id}`).set(bearer(u.token))).status).toBe(404);
  });
});

describe("Public personal workspaces", () => {
  test("every analysis is private, standalone or not", async () => {
    const res = await request(app).post("/api/v1/auth/register/personal").send({ fullName: "Pat Person", email: `pat-${Date.now()}@example.test`, password: PASSWORD });
    const token = res.body.data.accessToken;
    const d = (await uploadCsv(token)).body.data;
    const a = await ask(token, d.id);
    const row = await withTenant(res.body.data.organization.id, (tx) => tx.analysis.findFirst({ where: { id: a.id }, select: { visibility: true } }), res.body.data.user.id);
    expect(row.visibility).toBe("PRIVATE");
  });
});

describe("Row-Level Security enforces the same rule", () => {
  test("in the database, another member cannot read a private analysis or its results, even without the application filter", async () => {
    const rows = await withTenant(admin.organizationId, (tx) => tx.analysis.findMany({ where: { id: privateA.id } }), admin.userId);
    const results = await withTenant(admin.organizationId, (tx) => tx.analysisResult.findMany({ where: { analysisId: privateA.id } }), admin.userId);
    expect(rows).toHaveLength(0);
    expect(results).toHaveLength(0);
    const mine = await withTenant(admin.organizationId, (tx) => tx.analysisResult.findMany({ where: { analysisId: privateA.id } }), researcher.userId);
    expect(mine).toHaveLength(1);
  });

  test("another member cannot change a private analysis in the database", async () => {
    const n = await withTenant(admin.organizationId, (tx) => tx.$executeRaw`UPDATE "Analysis" SET question = 'changed' WHERE id = ${privateA.id}::uuid`, admin.userId);
    expect(n).toBe(0);
  });

  test("without a user context, private analyses are not readable", async () => {
    const rows = await withTenant(admin.organizationId, (tx) => tx.analysis.findMany({ where: { id: privateA.id } }));
    expect(rows).toHaveLength(0);
  });

  test("statistical results are untouched by the privacy columns", async () => {
    const r = await withTenant(admin.organizationId, (tx) => tx.analysisResult.findFirst({ where: { analysisId: privateA.id } }), researcher.userId);
    expect(typeof r.statisticalResults.pValue).toBe("number");
    expect(getPrisma()).toBeTruthy();
  });
});
