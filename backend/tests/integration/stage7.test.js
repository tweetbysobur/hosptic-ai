// Organisation selection, conversations, follow-up context, dataset rename, report rename and delete,
// richer list responses and PDF output. Runs against the real database with Row-Level Security.
const fs = require("fs");
const path = require("path");
const {
  app,
  request,
  registerOrg,
  registerUser,
  inviteAs,
  uploadCsv,
  fakeAi,
  PASSWORD,
  disconnectPrisma,
} = require("./helpers");
const { setZaiClientForTesting } = require("../../src/ai/zai.client");
const { env } = require("../../src/config/env");
const { withTenant } = require("../../src/db/tenant");

/** Audit rows are tenant data, so they are read inside the organisation's context. */
async function auditActions(organizationId, resourceId) {
  const rows = await withTenant(organizationId, (tx) => tx.auditLog.findMany({ where: { resourceId }, select: { action: true } }));
  return rows.map((r) => r.action);
}

afterAll(async () => {
  setZaiClientForTesting(null);
  await disconnectPrisma();
});

const bearer = (token) => ({ Authorization: `Bearer ${token}` });

async function login(email, organizationId) {
  return request(app).post("/api/v1/auth/login").send({ email, password: PASSWORD, ...(organizationId ? { organizationId } : {}) });
}

async function tokenFor(email, organizationId) {
  const res = await login(email, organizationId);
  if (res.status !== 200) throw new Error(`login failed ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data.accessToken;
}

const TTEST_AI = {
  intent: { analysisType: "INDEPENDENT_T_TEST", variables: { outcome: "Days", group: "Ward" }, rationale: "Two wards" },
  interpretation: "Ward B stays were longer than ward A stays. The difference is statistically significant. Welch's test was used.",
};

async function completedAnalysis(token, datasetId, extra = {}) {
  setZaiClientForTesting(fakeAi(TTEST_AI));
  const res = await request(app)
    .post("/api/v1/analysis")
    .set(bearer(token))
    .send({ datasetId, question: "Does length of stay differ between wards?", ...extra });
  setZaiClientForTesting(null);
  if (res.status !== 201 || res.body.data.status !== "COMPLETED") throw new Error(`analysis failed ${JSON.stringify(res.body)}`);
  return res.body.data;
}

/* ------------------------------------------------------------------ */
describe("organisation selection at sign-in", () => {
  let first;
  let second;
  let person;

  beforeAll(async () => {
    first = await registerOrg("First");
    second = await registerOrg("Second");
    person = await registerUser("Multi");
    expect((await inviteAs(first.token, person.email, "ANALYST")).status).toBe(201);
    expect((await inviteAs(second.token, person.email, "VIEWER")).status).toBe(201);
  });

  test("register returns the new organisation as the only membership", async () => {
    const org = await registerOrg("Single");
    const res = await login(org.email);
    expect(res.status).toBe(200);
    expect(res.body.data.memberships).toEqual([
      expect.objectContaining({ id: org.organizationId, role: "ORGANIZATION_ADMIN", name: expect.stringMatching(/Single Hospital/) }),
    ]);
    // Existing field kept: ids only, and only with more than one membership.
    expect(res.body.data.organizations).toBeUndefined();
  });

  test("login lists every active membership with organisation id, name and role", async () => {
    const res = await login(person.email);
    expect(res.status).toBe(200);
    const byId = Object.fromEntries(res.body.data.memberships.map((m) => [m.id, m]));
    expect(Object.keys(byId)).toHaveLength(3); // own personal organisation plus two invitations
    expect(byId[first.organizationId]).toMatchObject({ role: "ANALYST", name: expect.stringMatching(/First Hospital/) });
    expect(byId[second.organizationId]).toMatchObject({ role: "VIEWER", name: expect.stringMatching(/Second Hospital/) });
    expect(res.body.data.organizations).toHaveLength(3);
    // Without organizationId the oldest membership is used, as before.
    expect(res.body.data.role).toBe("ORGANIZATION_ADMIN");
  });

  test("login into a selected organisation issues a session for it", async () => {
    const res = await login(person.email, second.organizationId);
    expect(res.status).toBe(200);
    expect(res.body.data.organization.id).toBe(second.organizationId);
    expect(res.body.data.role).toBe("VIEWER");
    const me = await request(app).get("/api/v1/auth/me").set(bearer(res.body.data.accessToken));
    expect(me.body.data.organization.id).toBe(second.organizationId);
    expect(me.body.data.memberships.map((m) => m.id).sort()).toEqual(res.body.data.memberships.map((m) => m.id).sort());
  });

  test("an organisation the user does not belong to is rejected", async () => {
    const outsider = await registerOrg("Outsider");
    const res = await login(person.email, outsider.organizationId);
    expect(res.status).toBe(403);
    expect(res.body.error.message).toMatch(/not a member/);
  });

  test("an unknown organisation id is rejected the same way, and a malformed one fails validation", async () => {
    expect((await login(person.email, "00000000-0000-4000-8000-000000000000")).status).toBe(403);
    expect((await login(person.email, "not-a-uuid")).status).toBe(400);
  });

  test("a suspended membership cannot be selected and is not listed", async () => {
    const members = await request(app).get("/api/v1/organization/members").set(bearer(first.token));
    const membership = members.body.data.find((m) => m.user.email === person.email);
    expect((await request(app).patch(`/api/v1/organization/members/${membership.id}`).set(bearer(first.token)).send({ status: "SUSPENDED" })).status).toBe(200);
    expect((await login(person.email, first.organizationId)).status).toBe(403);
    const res = await login(person.email);
    expect(res.body.data.memberships.map((m) => m.id)).not.toContain(first.organizationId);
    await request(app).patch(`/api/v1/organization/members/${membership.id}`).set(bearer(first.token)).send({ status: "ACTIVE" });
  });

  test("a wrong password with a valid organisation is still 401", async () => {
    const res = await request(app).post("/api/v1/auth/login").send({ email: person.email, password: "Wrong-pass-999", organizationId: first.organizationId });
    expect(res.status).toBe(401);
  });
});

/* ------------------------------------------------------------------ */
describe("dataset list, rename and roles", () => {
  let admin;
  let researcher;
  let analyst;
  let viewer;
  let other;
  let adminDataset;
  let researcherDataset;

  beforeAll(async () => {
    admin = await registerOrg("Datasets");
    other = await registerOrg("Other datasets");
    researcher = await registerUser("Researcher");
    analyst = await registerUser("Analyst");
    viewer = await registerUser("Viewer");
    await inviteAs(admin.token, researcher.email, "RESEARCHER");
    await inviteAs(admin.token, analyst.email, "ANALYST");
    await inviteAs(admin.token, viewer.email, "VIEWER");
    researcher.token = await tokenFor(researcher.email, admin.organizationId);
    analyst.token = await tokenFor(analyst.email, admin.organizationId);
    viewer.token = await tokenFor(viewer.email, admin.organizationId);
    adminDataset = (await uploadCsv(admin.token, undefined, "Admin data")).body.data;
    researcherDataset = (await uploadCsv(researcher.token, undefined, "Researcher data")).body.data;
  });

  test("the list includes uploader, columns and a quality summary without the full report", async () => {
    const res = await request(app).get("/api/v1/datasets").set(bearer(viewer.token));
    expect(res.status).toBe(200);
    const item = res.body.data.items.find((d) => d.id === adminDataset.id);
    expect(item).toMatchObject({ name: "Admin data", uploadedById: admin.userId, originalFileName: "stays.csv", rowCount: 8, columnCount: 3 });
    expect(item.uploadedBy).toEqual({ id: admin.userId, fullName: "Datasets Admin" });
    expect(item.columns.map((c) => c.name)).toEqual(["Ward", "Days", "Outcome"]);
    expect(item.columns[1]).toMatchObject({ inferredType: "NUMERIC", missingCount: 0 });
    expect(item.qualitySummary).toMatchObject({ level: expect.any(String), counts: expect.any(Object), duplicateRows: expect.any(Number) });
    expect(item.qualityReport).toBeUndefined();
    expect(item.storageKey).toBeUndefined();
    expect(res.body.data.meta).toMatchObject({ page: 1, total: 2 });
  });

  test("the detail view has the same fields", async () => {
    const res = await request(app).get(`/api/v1/datasets/${adminDataset.id}`).set(bearer(viewer.token));
    expect(res.status).toBe(200);
    expect(res.body.data.uploadedBy.fullName).toBe("Datasets Admin");
    expect(res.body.data.qualitySummary).toBeTruthy();
    expect(res.body.data.columns).toHaveLength(3);
  });

  test("an administrator renames any dataset; the file and metadata are unchanged", async () => {
    const res = await request(app).patch(`/api/v1/datasets/${researcherDataset.id}`).set(bearer(admin.token)).send({ name: "  Renamed by admin  " });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ id: researcherDataset.id, name: "Renamed by admin", originalFileName: "stays.csv", rowCount: 8, fileSize: researcherDataset.fileSize });
    const preview = await request(app).get(`/api/v1/datasets/${researcherDataset.id}/preview`).set(bearer(admin.token));
    expect(preview.body.data.headers).toEqual(["Ward", "Days", "Outcome"]);
    expect(await auditActions(admin.organizationId, researcherDataset.id)).toContain("dataset.updated");
  });

  test("a researcher renames their own dataset but not someone else's", async () => {
    expect((await request(app).patch(`/api/v1/datasets/${researcherDataset.id}`).set(bearer(researcher.token)).send({ name: "Mine", description: "My notes" })).status).toBe(200);
    const denied = await request(app).patch(`/api/v1/datasets/${adminDataset.id}`).set(bearer(researcher.token)).send({ name: "Not mine" });
    expect(denied.status).toBe(403);
    expect(denied.body.error.message).toMatch(/only the datasets they uploaded/);
  });

  test("analysts and viewers cannot rename", async () => {
    expect((await request(app).patch(`/api/v1/datasets/${adminDataset.id}`).set(bearer(analyst.token)).send({ name: "X" })).status).toBe(403);
    expect((await request(app).patch(`/api/v1/datasets/${adminDataset.id}`).set(bearer(viewer.token)).send({ name: "X" })).status).toBe(403);
  });

  test("invalid names are rejected", async () => {
    const url = `/api/v1/datasets/${adminDataset.id}`;
    expect((await request(app).patch(url).set(bearer(admin.token)).send({ name: "   " })).status).toBe(400);
    expect((await request(app).patch(url).set(bearer(admin.token)).send({ name: "x".repeat(161) })).status).toBe(400);
    expect((await request(app).patch(url).set(bearer(admin.token)).send({ name: "bad\u0007name" })).status).toBe(400);
    expect((await request(app).patch(url).set(bearer(admin.token)).send({})).status).toBe(400);
    expect((await request(app).patch(url).set(bearer(admin.token)).send({ name: "ok", storageKey: "x" })).status).toBe(400);
  });

  test("missing, deleted and other-organisation datasets are 404", async () => {
    expect((await request(app).patch("/api/v1/datasets/00000000-0000-4000-8000-000000000000").set(bearer(admin.token)).send({ name: "X" })).status).toBe(404);
    expect((await request(app).patch(`/api/v1/datasets/${adminDataset.id}`).set(bearer(other.token)).send({ name: "Stolen" })).status).toBe(404);
    const gone = (await uploadCsv(admin.token, undefined, "Gone")).body.data;
    await request(app).delete(`/api/v1/datasets/${gone.id}`).set(bearer(admin.token));
    expect((await request(app).patch(`/api/v1/datasets/${gone.id}`).set(bearer(admin.token)).send({ name: "Back" })).status).toBe(404);
    const unchanged = await request(app).get(`/api/v1/datasets/${adminDataset.id}`).set(bearer(admin.token));
    expect(unchanged.body.data.name).toBe("Admin data");
  });

  test("another organisation's list never includes these datasets", async () => {
    const res = await request(app).get("/api/v1/datasets").set(bearer(other.token));
    expect(res.body.data.items.map((d) => d.id)).not.toContain(adminDataset.id);
  });
});

/* ------------------------------------------------------------------ */
describe("conversations and follow-up context", () => {
  let owner;
  let colleague;
  let viewer;
  let other;
  let datasetId;
  let secondDatasetId;

  beforeAll(async () => {
    owner = await registerOrg("Conversations");
    other = await registerOrg("Other conversations");
    colleague = await registerUser("Colleague");
    viewer = await registerUser("Conversation viewer");
    await inviteAs(owner.token, colleague.email, "ORGANIZATION_ADMIN");
    await inviteAs(owner.token, viewer.email, "VIEWER");
    colleague.token = await tokenFor(colleague.email, owner.organizationId);
    viewer.token = await tokenFor(viewer.email, owner.organizationId);
    datasetId = (await uploadCsv(owner.token)).body.data.id;
    secondDatasetId = (await uploadCsv(owner.token, undefined, "Second")).body.data.id;
  });

  afterEach(() => setZaiClientForTesting(null));

  /** Fake AI that records what the method selector was sent. */
  function recordingAi(intents) {
    const sent = [];
    let i = 0;
    return {
      sent,
      client: {
        completeJson: async ({ system, user }) => {
          if (system.includes("statistical method selector")) {
            sent.push(JSON.parse(user));
            const intent = intents[Math.min(i, intents.length - 1)];
            i += 1;
            return intent;
          }
          return { interpretation: "The difference between wards is statistically significant in this sample. Welch's test was used." };
        },
      },
    };
  }

  test("create, list, open, continue, rename and delete a conversation", async () => {
    const created = await request(app).post("/api/v1/conversations").set(bearer(owner.token)).send({ datasetId });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ datasetId, title: null, turnCount: 0, dataset: { id: datasetId, available: true } });
    const id = created.body.data.id;

    const ai = recordingAi([
      { analysisType: "INDEPENDENT_T_TEST", variables: { outcome: "Days", group: "Ward" } },
      { analysisType: "CHI_SQUARE", variables: { outcome: "Outcome", group: "Ward" }, followUp: true },
    ]);
    setZaiClientForTesting(ai.client);

    const first = await request(app).post("/api/v1/analysis").set(bearer(owner.token)).send({ datasetId, question: "Does length of stay differ between wards?", conversationId: id });
    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({ status: "COMPLETED", conversationId: id, followUpOfId: null, context: { followUp: false, separateAnalysis: true } });
    expect(ai.sent[0].previousTurns).toBeUndefined();

    const second = await request(app).post("/api/v1/analysis").set(bearer(owner.token)).send({ datasetId, question: "And what about the outcome, by the same grouping?", conversationId: id });
    expect(second.status).toBe(201);
    // The selector saw the first question, its method and columns, and nothing else.
    expect(ai.sent[1].previousTurns).toEqual([
      { question: "Does length of stay differ between wards?", analysisType: "INDEPENDENT_T_TEST", variables: { outcome: "Days", group: "Ward" } },
    ]);
    expect(JSON.stringify(ai.sent[1].previousTurns)).not.toMatch(/pValue|interpretation|mean/);
    expect(second.body.data).toMatchObject({
      followUpOfId: first.body.data.id,
      context: { followUp: true, separateAnalysis: false, basedOn: { id: first.body.data.id } },
    });
    expect(second.body.data.methodology.conversationContext).toMatchObject({ followUp: true, turnsProvided: 1 });

    const list = await request(app).get("/api/v1/conversations").set(bearer(owner.token));
    expect(list.status).toBe(200);
    const row = list.body.data.items.find((c) => c.id === id);
    expect(row).toMatchObject({ title: "Does length of stay differ between wards?", turnCount: 2, lastTurn: { id: second.body.data.id } });

    const opened = await request(app).get(`/api/v1/conversations/${id}`).set(bearer(owner.token));
    expect(opened.status).toBe(200);
    expect(opened.body.data.turns.map((t) => t.id)).toEqual([first.body.data.id, second.body.data.id]);
    expect(opened.body.data.turns[0].results.pValue).toEqual(expect.any(Number));
    expect(opened.body.data.turns[1].context.basedOn.question).toMatch(/length of stay/);

    const renamed = await request(app).patch(`/api/v1/conversations/${id}`).set(bearer(owner.token)).send({ title: "Ward stays" });
    expect(renamed.status).toBe(200);
    expect(renamed.body.data.title).toBe("Ward stays");

    const removed = await request(app).delete(`/api/v1/conversations/${id}`).set(bearer(owner.token));
    expect(removed.body.data).toEqual({ id, deleted: true });
    expect((await request(app).get(`/api/v1/conversations/${id}`).set(bearer(owner.token))).status).toBe(404);
    // The analyses stay as organisation records, unlinked.
    const kept = await request(app).get(`/api/v1/analysis/${first.body.data.id}`).set(bearer(owner.token));
    expect(kept.status).toBe(200);
    expect(kept.body.data.conversationId).toBeNull();
  });

  test("a separate conversation gets no context from another conversation", async () => {
    const a = (await request(app).post("/api/v1/conversations").set(bearer(owner.token)).send({ datasetId })).body.data.id;
    const b = (await request(app).post("/api/v1/conversations").set(bearer(owner.token)).send({ datasetId })).body.data.id;
    const ai = recordingAi([{ analysisType: "INDEPENDENT_T_TEST", variables: { outcome: "Days", group: "Ward" }, followUp: true }]);
    setZaiClientForTesting(ai.client);
    await request(app).post("/api/v1/analysis").set(bearer(owner.token)).send({ datasetId, question: "Does length of stay differ between wards?", conversationId: a });
    const inB = await request(app).post("/api/v1/analysis").set(bearer(owner.token)).send({ datasetId, question: "Does length of stay differ between wards?", conversationId: b });
    expect(ai.sent[1].previousTurns).toBeUndefined();
    // Even if the model claims a follow-up, a first turn has nothing to follow.
    expect(inB.body.data.context).toMatchObject({ followUp: false, separateAnalysis: true });
    // Without a conversation the old behaviour is unchanged.
    const plain = await request(app).post("/api/v1/analysis").set(bearer(owner.token)).send({ datasetId, question: "Does length of stay differ between wards?" });
    expect(plain.body.data.conversationId).toBeNull();
    expect(plain.body.data.context).toBeNull();
    expect(ai.sent[2].previousTurns).toBeUndefined();
  });

  test("a conversation about one dataset cannot take questions about another", async () => {
    const id = (await request(app).post("/api/v1/conversations").set(bearer(owner.token)).send({ datasetId })).body.data.id;
    setZaiClientForTesting(fakeAi(TTEST_AI));
    const res = await request(app).post("/api/v1/analysis").set(bearer(owner.token)).send({ datasetId: secondDatasetId, question: "Does length of stay differ between wards?", conversationId: id });
    expect(res.status).toBe(422);
    expect(res.body.error.message).toMatch(/different dataset/);
  });

  test("conversations are private: another member of the same organisation cannot list, open, continue, rename or delete them", async () => {
    const id = (await request(app).post("/api/v1/conversations").set(bearer(owner.token)).send({ datasetId })).body.data.id;
    const theirs = await request(app).get("/api/v1/conversations").set(bearer(colleague.token));
    expect(theirs.body.data.items.map((c) => c.id)).not.toContain(id);
    expect((await request(app).get(`/api/v1/conversations/${id}`).set(bearer(colleague.token))).status).toBe(404);
    expect((await request(app).patch(`/api/v1/conversations/${id}`).set(bearer(colleague.token)).send({ title: "x" })).status).toBe(404);
    expect((await request(app).delete(`/api/v1/conversations/${id}`).set(bearer(colleague.token))).status).toBe(404);
    setZaiClientForTesting(fakeAi(TTEST_AI));
    const cont = await request(app).post("/api/v1/analysis").set(bearer(colleague.token)).send({ datasetId, question: "Does length of stay differ between wards?", conversationId: id });
    expect(cont.status).toBe(404);
    // Row-Level Security alone also hides it: query as the colleague with no application filter.
    const seen = await withTenant(owner.organizationId, (tx) => tx.conversation.findMany({ where: { id } }), colleague.userId);
    expect(seen).toHaveLength(0);
  });

  test("another organisation cannot reach the conversation, even with the right id", async () => {
    const id = (await request(app).post("/api/v1/conversations").set(bearer(owner.token)).send({ datasetId })).body.data.id;
    expect((await request(app).get(`/api/v1/conversations/${id}`).set(bearer(other.token))).status).toBe(404);
    expect((await request(app).delete(`/api/v1/conversations/${id}`).set(bearer(other.token))).status).toBe(404);
    const otherDataset = (await uploadCsv(other.token)).body.data.id;
    expect((await request(app).post("/api/v1/conversations").set(bearer(other.token)).send({ datasetId })).status).toBe(404);
    setZaiClientForTesting(fakeAi(TTEST_AI));
    expect((await request(app).post("/api/v1/analysis").set(bearer(other.token)).send({ datasetId: otherDataset, question: "Does length of stay differ between wards?", conversationId: id })).status).toBe(404);
  });

  test("viewers cannot start conversations; invalid input is rejected", async () => {
    expect((await request(app).post("/api/v1/conversations").set(bearer(viewer.token)).send({ datasetId })).status).toBe(403);
    expect((await request(app).get("/api/v1/conversations").set(bearer(viewer.token))).status).toBe(200);
    expect((await request(app).post("/api/v1/conversations").set(bearer(owner.token)).send({ datasetId: "nope" })).status).toBe(400);
    expect((await request(app).post("/api/v1/conversations").set(bearer(owner.token)).send({ datasetId: "00000000-0000-4000-8000-000000000000" })).status).toBe(404);
    const id = (await request(app).post("/api/v1/conversations").set(bearer(owner.token)).send({ datasetId })).body.data.id;
    expect((await request(app).patch(`/api/v1/conversations/${id}`).set(bearer(owner.token)).send({ title: "" })).status).toBe(400);
    expect((await request(app).post("/api/v1/analysis").set(bearer(owner.token)).send({ datasetId, question: "Does it differ?", conversationId: "x" })).status).toBe(400);
    expect((await request(app).get("/api/v1/conversations")).status).toBe(401);
  });
});

/* ------------------------------------------------------------------ */
describe("report list, rename, delete and PDF", () => {
  let admin;
  let researcher;
  let analyst;
  let viewer;
  let other;
  let datasetId;
  let analysis;

  beforeAll(async () => {
    admin = await registerOrg("Reports");
    other = await registerOrg("Other reports");
    researcher = await registerUser("Report researcher");
    analyst = await registerUser("Report analyst");
    viewer = await registerUser("Report viewer");
    await inviteAs(admin.token, researcher.email, "RESEARCHER");
    await inviteAs(admin.token, analyst.email, "ANALYST");
    await inviteAs(admin.token, viewer.email, "VIEWER");
    researcher.token = await tokenFor(researcher.email, admin.organizationId);
    analyst.token = await tokenFor(analyst.email, admin.organizationId);
    viewer.token = await tokenFor(viewer.email, admin.organizationId);
    datasetId = (await uploadCsv(admin.token, undefined, "Ward stays")).body.data.id;
    analysis = await completedAnalysis(admin.token, datasetId);
  });

  const createReport = async (token, title = "Ward stay comparison") =>
    request(app).post("/api/v1/reports").set(bearer(token)).send({ analysisId: analysis.id, title });

  test("the list carries dataset, analysis context, author and status", async () => {
    const created = await createReport(admin.token);
    expect(created.status).toBe(201);
    expect(created.body.data.status).toBe("READY");
    const res = await request(app).get("/api/v1/reports").set(bearer(viewer.token));
    const item = res.body.data.items.find((r) => r.id === created.body.data.id);
    expect(item).toMatchObject({
      title: "Ward stay comparison",
      status: "READY",
      downloadPath: `/api/v1/reports/${item.id}/download`,
      fileName: "Ward stay comparison.pdf",
      generatedBy: { id: admin.userId, fullName: "Reports Admin" },
      analysis: { id: analysis.id, question: analysis.question, analysisType: "INDEPENDENT_T_TEST", method: expect.stringMatching(/Welch/), status: "COMPLETED" },
      dataset: { id: datasetId, name: "Ward stays", available: true, rowCount: 8 },
    });
    expect(item.analysis.results).toBeUndefined();
    expect(item.storageKey).toBeUndefined();
    const filtered = await request(app).get(`/api/v1/reports?datasetId=${datasetId}`).set(bearer(admin.token));
    expect(filtered.body.data.items.every((r) => r.dataset.id === datasetId)).toBe(true);
  });

  test("the PDF uses Hosptic branding, readable sample sizes and the report title as file name", async () => {
    const created = await createReport(admin.token, "Stay report: wards A/B");
    const res = await request(app).get(`/api/v1/reports/${created.body.data.id}/download`).set(bearer(viewer.token)).buffer(true).parse((r, cb) => {
      const chunks = [];
      r.on("data", (c) => chunks.push(c));
      r.on("end", () => cb(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("application/pdf");
    expect(res.headers["content-disposition"]).toBe(`attachment; filename="Stay report wards A-B.pdf"; filename*=UTF-8''Stay%20report%20wards%20A-B.pdf`);
    const pdf = res.body.toString("latin1");
    expect(pdf.startsWith("%PDF")).toBe(true);
    expect(pdf).toContain("(Hosptic)");
    expect(pdf).not.toMatch(/Hosptic AI/);
  });

  test("a researcher renames and deletes only reports they generated", async () => {
    const own = (await createReport(researcher.token, "Researcher report")).body.data;
    const adminReport = (await createReport(admin.token, "Admin report")).body.data;
    const renamed = await request(app).patch(`/api/v1/reports/${own.id}`).set(bearer(researcher.token)).send({ title: "Researcher report, final" });
    expect(renamed.status).toBe(200);
    expect(renamed.body.data).toMatchObject({ id: own.id, title: "Researcher report, final", status: "READY", fileName: "Researcher report, final.pdf" });
    expect((await request(app).patch(`/api/v1/reports/${adminReport.id}`).set(bearer(researcher.token)).send({ title: "Mine now" })).status).toBe(403);
    expect((await request(app).delete(`/api/v1/reports/${adminReport.id}`).set(bearer(researcher.token))).status).toBe(403);
    expect((await request(app).delete(`/api/v1/reports/${own.id}`).set(bearer(researcher.token))).body.data).toEqual({ id: own.id, deleted: true });
  });

  test("renaming a ready report regenerates its PDF with the new title", async () => {
    const report = (await createReport(admin.token, "Before rename")).body.data;
    const file = path.resolve(env.STORAGE_LOCAL_DIR, `organizations/${admin.organizationId}/reports/${report.id}.pdf`);
    const before = fs.readFileSync(file).toString("latin1");
    expect(before).toContain("(Before rename)");
    await request(app).patch(`/api/v1/reports/${report.id}`).set(bearer(admin.token)).send({ title: "After rename" });
    const after = fs.readFileSync(file).toString("latin1");
    expect(after).toContain("(After rename)");
    expect(after).not.toMatch(/Before rename/);
  });

  test("analysts and viewers cannot rename or delete reports", async () => {
    const report = (await createReport(admin.token, "Protected report")).body.data;
    for (const token of [analyst.token, viewer.token]) {
      expect((await request(app).patch(`/api/v1/reports/${report.id}`).set(bearer(token)).send({ title: "Changed" })).status).toBe(403);
      expect((await request(app).delete(`/api/v1/reports/${report.id}`).set(bearer(token))).status).toBe(403);
    }
  });

  test("deleting removes the record and the PDF, keeps the analysis and writes an audit entry", async () => {
    const report = (await createReport(admin.token, "To delete")).body.data;
    const file = path.resolve(env.STORAGE_LOCAL_DIR, `organizations/${admin.organizationId}/reports/${report.id}.pdf`);
    expect(fs.existsSync(file)).toBe(true);
    const res = await request(app).delete(`/api/v1/reports/${report.id}`).set(bearer(admin.token));
    expect(res.status).toBe(200);
    expect(fs.existsSync(file)).toBe(false);
    expect((await request(app).get(`/api/v1/reports/${report.id}`).set(bearer(admin.token))).status).toBe(404);
    expect((await request(app).get(`/api/v1/reports/${report.id}/download`).set(bearer(admin.token))).status).toBe(404);
    expect((await request(app).get(`/api/v1/analysis/${analysis.id}`).set(bearer(admin.token))).status).toBe(200);
    expect(await auditActions(admin.organizationId, report.id)).toContain("report.deleted");
    expect((await request(app).delete(`/api/v1/reports/${report.id}`).set(bearer(admin.token))).status).toBe(404);
  });

  test("if the file cannot be removed the record stays", async () => {
    const report = (await createReport(admin.token, "Storage failure")).body.data;
    const { getStorage, setStorageForTesting } = require("../../src/storage");
    const real = getStorage();
    setStorageForTesting({ ...real, get: real.get.bind(real), put: real.put.bind(real), remove: async () => { throw new Error("storage down"); } });
    const res = await request(app).delete(`/api/v1/reports/${report.id}`).set(bearer(admin.token));
    setStorageForTesting(real);
    expect(res.status).toBe(500);
    expect((await request(app).get(`/api/v1/reports/${report.id}`).set(bearer(admin.token))).status).toBe(200);
    setStorageForTesting(null);
  });

  test("another organisation cannot rename, delete or list the reports", async () => {
    const report = (await createReport(admin.token, "Private report")).body.data;
    expect((await request(app).patch(`/api/v1/reports/${report.id}`).set(bearer(other.token)).send({ title: "Mine" })).status).toBe(404);
    expect((await request(app).delete(`/api/v1/reports/${report.id}`).set(bearer(other.token))).status).toBe(404);
    const list = await request(app).get("/api/v1/reports").set(bearer(other.token));
    expect(list.body.data.items.map((r) => r.id)).not.toContain(report.id);
    // Row-Level Security alone also blocks the delete from another tenant context.
    const result = await withTenant(other.organizationId, (tx) => tx.report.deleteMany({ where: { id: report.id } }), other.userId);
    expect(result.count).toBe(0);
  });

  test("invalid titles and ids are rejected; missing reports are 404", async () => {
    const report = (await createReport(admin.token, "Valid title")).body.data;
    expect((await request(app).patch(`/api/v1/reports/${report.id}`).set(bearer(admin.token)).send({ title: "ab" })).status).toBe(400);
    expect((await request(app).patch(`/api/v1/reports/${report.id}`).set(bearer(admin.token)).send({ title: "x".repeat(161) })).status).toBe(400);
    expect((await request(app).patch(`/api/v1/reports/${report.id}`).set(bearer(admin.token)).send({ title: "Good", status: "READY" })).status).toBe(400);
    expect((await request(app).patch("/api/v1/reports/not-a-uuid").set(bearer(admin.token)).send({ title: "Good title" })).status).toBe(400);
    expect((await request(app).delete("/api/v1/reports/00000000-0000-4000-8000-000000000000").set(bearer(admin.token))).status).toBe(404);
  });
});

/* ------------------------------------------------------------------ */
describe("explanation checks in the pipeline", () => {
  let owner;
  let datasetId;

  beforeAll(async () => {
    owner = await registerOrg("Explain");
    datasetId = (await uploadCsv(owner.token)).body.data.id;
  });

  afterEach(() => setZaiClientForTesting(null));

  test("a draft that denies causation is accepted", async () => {
    setZaiClientForTesting(fakeAi({ ...TTEST_AI, interpretation: "Ward B stays were longer. The difference is statistically significant, but this association does not prove that the ward causes longer stays." }));
    const res = await request(app).post("/api/v1/analysis").set(bearer(owner.token)).send({ datasetId, question: "Does length of stay differ between wards?" });
    expect(res.body.data.interpretation).toMatch(/does not prove/);
    expect(res.body.data.methodology.interpretationCheck).toEqual({ passed: true, attempts: 1 });
  });

  test("a rejected draft is retried once with feedback, and the corrected draft is kept", async () => {
    const calls = [];
    setZaiClientForTesting({
      completeJson: async ({ system }) => {
        if (system.includes("statistical method selector")) return TTEST_AI.intent;
        calls.push(system);
        return calls.length === 1
          ? { interpretation: "Ward B patients stayed 87.3 days longer, which is statistically significant." }
          : { interpretation: "Ward B stays were longer than ward A stays. The difference is statistically significant." };
      },
    });
    const res = await request(app).post("/api/v1/analysis").set(bearer(owner.token)).send({ datasetId, question: "Does length of stay differ between wards?" });
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatch(/rejected because it used numbers that are not in the results \(87\.3\)/);
    expect(res.body.data.interpretation).toMatch(/longer than ward A/);
    expect(res.body.data.methodology.interpretationCheck).toEqual({ passed: true, attempts: 2 });
  });

  test("when both drafts fail, the statistics are kept and the reason names the problem", async () => {
    setZaiClientForTesting(fakeAi({ ...TTEST_AI, interpretation: "Staying in ward B causes a 87.3 day increase in stay." }));
    const res = await request(app).post("/api/v1/analysis").set(bearer(owner.token)).send({ datasetId, question: "Does length of stay differ between wards?" });
    expect(res.body.data.status).toBe("COMPLETED");
    expect(res.body.data.interpretation).toBeNull();
    expect(res.body.data.results.pValue).toEqual(expect.any(Number));
    expect(res.body.data.methodology.interpretationCheck).toMatchObject({ passed: false, attempts: 2 });
    expect(res.body.data.limitations.join(" ")).toMatch(/Interpretation not generated: The interpretation introduced numbers that are not in the results \(87\.3\)/);
  });
});
