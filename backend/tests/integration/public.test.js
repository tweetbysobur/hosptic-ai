// Hosptic Public: personal accounts on the existing tenant model, isolated from Provider
// organisations and from each other, with no organisation management.
const { app, request, registerOrg, inviteAs, uploadCsv, fakeAi, PASSWORD, disconnectPrisma } = require("./helpers");
const { setZaiClientForTesting } = require("../../src/ai/zai.client");
const { withTenant } = require("../../src/db/tenant");

const uniq = () => Math.random().toString(36).slice(2, 10);
const bearer = (t) => ({ Authorization: `Bearer ${t}` });
const TTEST = { intent: { analysisType: "INDEPENDENT_T_TEST", variables: { outcome: "Days", group: "Ward" }, rationale: "Two wards" }, interpretation: "Ward B stays were longer than ward A stays. The difference is statistically significant. Welch's test was used." };

afterAll(async () => {
  setZaiClientForTesting(null);
  await disconnectPrisma();
});

async function registerPublic(label = "Pat") {
  const email = `public-${uniq()}@example.test`;
  const res = await request(app).post("/api/v1/auth/register/personal").send({ fullName: `${label} Person`, email, password: PASSWORD });
  if (res.status !== 201) throw new Error(`personal register failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { email, res, token: res.body.data.accessToken, userId: res.body.data.user.id, workspaceId: res.body.data.organization.id };
}

describe("personal registration", () => {
  test("creates a personal account with its own workspace and signs in", async () => {
    const p = await registerPublic();
    const d = p.res.body.data;
    expect(d.organization.kind).toBe("PERSONAL");
    expect(d.role).toBe("PERSONAL_OWNER");
    expect(d.memberships).toEqual([expect.objectContaining({ id: p.workspaceId, kind: "PERSONAL", role: "PERSONAL_OWNER" })]);
    expect(p.res.headers["set-cookie"].join(";")).toMatch(/access_token=.*HttpOnly/);
    const me = await request(app).get("/api/v1/auth/me").set(bearer(p.token));
    expect(me.body.data.organization).toMatchObject({ id: p.workspaceId, kind: "PERSONAL" });
  });

  test("organisation fields are refused, and validation matches Provider registration", async () => {
    const withOrg = await request(app).post("/api/v1/auth/register/personal").send({ fullName: "Pat Person", email: `x-${uniq()}@example.test`, password: PASSWORD, organizationName: "Sneaky Org" });
    expect(withOrg.status).toBe(400);
    const weak = await request(app).post("/api/v1/auth/register/personal").send({ fullName: "Pat Person", email: `x-${uniq()}@example.test`, password: "short" });
    expect(weak.status).toBe(400);
    const badEmail = await request(app).post("/api/v1/auth/register/personal").send({ fullName: "Pat Person", email: "not-an-email", password: PASSWORD });
    expect(badEmail.status).toBe(400);
  });

  test("an email already used by any account is refused, Provider or Public", async () => {
    const p = await registerPublic();
    const again = await request(app).post("/api/v1/auth/register/personal").send({ fullName: "Pat Again", email: p.email, password: PASSWORD });
    expect(again.status).toBe(409);
    const provider = await registerOrg("Taken");
    const clash = await request(app).post("/api/v1/auth/register/personal").send({ fullName: "Pat Clash", email: provider.email, password: PASSWORD });
    expect(clash.status).toBe(409);
  });

  test("Provider registration still creates an organisation and an administrator", async () => {
    const org = await registerOrg("Still");
    const me = await request(app).get("/api/v1/auth/me").set(bearer(org.token));
    expect(me.body.data.organization.kind).toBe("PROVIDER");
    expect(me.body.data.role).toBe("ORGANIZATION_ADMIN");
  });
});

describe("personal sign-in and refresh", () => {
  test("sign-in opens the personal workspace with no choice to make, and refresh keeps it", async () => {
    const p = await registerPublic();
    const login = await request(app).post("/api/v1/auth/login").send({ email: p.email, password: PASSWORD });
    expect(login.status).toBe(200);
    expect(login.body.data.organization.kind).toBe("PERSONAL");
    expect(login.body.data.memberships.length).toBe(1);
    const pairs = login.headers["set-cookie"].map((c) => c.split(";")[0]);
    const csrf = pairs.find((c) => c.startsWith("csrf_token=")).split("=")[1];
    const refreshed = await request(app).post("/api/v1/auth/refresh").set("Cookie", pairs.join("; ")).set("X-CSRF-Token", csrf);
    expect(refreshed.status).toBe(200);
    const me = await request(app).get("/api/v1/auth/me").set(bearer(refreshed.body.data.accessToken));
    expect(me.body.data.organization).toMatchObject({ id: p.workspaceId, kind: "PERSONAL" });
    const out = await request(app).post("/api/v1/auth/logout").set("Cookie", pairs.join("; ")).set("X-CSRF-Token", csrf);
    expect(out.status).toBe(200);
  });
});

describe("personal workspace permissions", () => {
  test("the owner works with their own data end to end", async () => {
    const p = await registerPublic();
    const ds = await uploadCsv(p.token);
    expect(ds.status).toBe(201);
    const id = ds.body.data.id;
    expect((await request(app).get(`/api/v1/datasets/${id}/preview`).set(bearer(p.token))).status).toBe(200);
    expect((await request(app).patch(`/api/v1/datasets/${id}`).set(bearer(p.token)).send({ name: "My stays" })).status).toBe(200);
    setZaiClientForTesting(fakeAi(TTEST));
    const conv = await request(app).post("/api/v1/conversations").set(bearer(p.token)).send({ datasetId: id });
    expect(conv.status).toBe(201);
    const a = await request(app).post("/api/v1/analysis").set(bearer(p.token)).send({ datasetId: id, question: "Do days differ by ward?", conversationId: conv.body.data.id });
    expect(a.body.data.status).toBe("COMPLETED");
    const rep = await request(app).post("/api/v1/reports").set(bearer(p.token)).send({ analysisId: a.body.data.id, title: "My report" });
    expect(rep.status).toBe(201);
    expect((await request(app).patch(`/api/v1/reports/${rep.body.data.id}`).set(bearer(p.token)).send({ title: "My final report" })).status).toBe(200);
    expect((await request(app).delete(`/api/v1/reports/${rep.body.data.id}`).set(bearer(p.token))).status).toBe(200);
    expect((await request(app).delete(`/api/v1/datasets/${id}`).set(bearer(p.token))).status).toBe(200);
  });

  test("no member management and no organisation settings, by role and by workspace kind", async () => {
    const p = await registerPublic();
    expect((await request(app).get("/api/v1/organization/members").set(bearer(p.token))).status).toBe(403);
    expect((await request(app).post("/api/v1/organization/members/invite").set(bearer(p.token)).send({ email: "someone@example.test", role: "VIEWER" })).status).toBe(403);
    expect((await request(app).patch("/api/v1/organization").set(bearer(p.token)).send({ name: "Now an org" })).status).toBe(403);
    expect((await request(app).get("/api/v1/organization").set(bearer(p.token))).body.data.kind).toBe("PERSONAL");
  });

  test("nobody can be added to a personal workspace, even if a role check were bypassed", async () => {
    const p = await registerPublic();
    const outsider = await registerPublic("Out");
    const service = require("../../src/services/organization.service");
    const ownerAsAdmin = { userId: p.userId, organizationId: p.workspaceId, role: "ORGANIZATION_ADMIN" };
    await expect(service.inviteMember(ownerAsAdmin, { email: outsider.email, role: "VIEWER" })).rejects.toThrow(/personal workspace/);
    await expect(service.updateOrganization(ownerAsAdmin, { name: "Org" })).rejects.toThrow(/personal workspace/);
    const count = await withTenant(p.workspaceId, (tx) => tx.membership.count({ where: { organizationId: p.workspaceId } }));
    expect(count).toBe(1);
  });

  test("the Provider role list cannot grant PERSONAL_OWNER", async () => {
    const org = await registerOrg("NoOwner");
    const p = await registerPublic();
    const res = await inviteAs(org.token, p.email, "PERSONAL_OWNER");
    expect(res.status).toBe(400);
  });
});

describe("isolation between Public and Provider", () => {
  let pub;
  let other;
  let org;
  let pubData;
  let orgData;
  beforeAll(async () => {
    pub = await registerPublic("Iso");
    other = await registerPublic("Other");
    org = await registerOrg("IsoOrg");
    setZaiClientForTesting(fakeAi(TTEST));
    const make = async (token) => {
      const ds = (await uploadCsv(token)).body.data;
      const conv = (await request(app).post("/api/v1/conversations").set(bearer(token)).send({ datasetId: ds.id })).body.data;
      const an = (await request(app).post("/api/v1/analysis").set(bearer(token)).send({ datasetId: ds.id, question: "Do days differ by ward?", conversationId: conv.id })).body.data;
      const rep = (await request(app).post("/api/v1/reports").set(bearer(token)).send({ analysisId: an.id })).body.data;
      return { ds, conv, an, rep };
    };
    pubData = await make(pub.token);
    orgData = await make(org.token);
  });

  const reads = (d) => [
    `/api/v1/datasets/${d.ds.id}`, `/api/v1/datasets/${d.ds.id}/preview`, `/api/v1/datasets/${d.ds.id}/quality`, `/api/v1/datasets/${d.ds.id}/download`,
    `/api/v1/analysis/${d.an.id}`, `/api/v1/conversations/${d.conv.id}`, `/api/v1/reports/${d.rep.id}`, `/api/v1/reports/${d.rep.id}/download`,
  ];
  const writes = (d) => [
    ["patch", `/api/v1/datasets/${d.ds.id}`, { name: "Taken" }], ["delete", `/api/v1/datasets/${d.ds.id}`],
    ["patch", `/api/v1/reports/${d.rep.id}`, { title: "Taken over" }], ["delete", `/api/v1/reports/${d.rep.id}`],
    ["patch", `/api/v1/conversations/${d.conv.id}`, { title: "Taken" }], ["delete", `/api/v1/conversations/${d.conv.id}`],
    ["post", "/api/v1/analysis", { datasetId: d.ds.id, question: "Do days differ by ward?" }],
    ["post", "/api/v1/conversations", { datasetId: d.ds.id }],
  ];

  test.each([
    ["a Public user", "Provider", () => pub, () => orgData],
    ["a Provider administrator", "a Public user's", () => org, () => pubData],
    ["another Public user", "a Public user's", () => other, () => pubData],
  ])("%s cannot read or change %s data", async (_, __, who, data) => {
    const caller = who();
    const d = data();
    for (const url of reads(d)) {
      const res = await request(app).get(url).set(bearer(caller.token));
      expect([403, 404]).toContain(res.status);
    }
    for (const [method, url, body] of writes(d)) {
      const res = await request(app)[method](url).set(bearer(caller.token)).send(body || {});
      expect([403, 404, 422]).toContain(res.status);
    }
    for (const list of ["/api/v1/datasets", "/api/v1/reports", "/api/v1/analysis", "/api/v1/conversations"]) {
      const res = await request(app).get(list).set(bearer(caller.token));
      const ids = res.body.data.items.map((x) => x.id);
      expect(ids).not.toEqual(expect.arrayContaining([d.ds.id]));
      expect(ids).not.toEqual(expect.arrayContaining([d.rep.id, d.an.id, d.conv.id].filter(Boolean)));
    }
  });

  test("the owner's data is untouched after all the attempts", async () => {
    expect((await request(app).get(`/api/v1/reports/${pubData.rep.id}`).set(bearer(pub.token))).body.data.title).toBe(pubData.rep.title);
    expect((await request(app).get(`/api/v1/conversations/${pubData.conv.id}`).set(bearer(pub.token))).status).toBe(200);
    expect((await request(app).get(`/api/v1/datasets/${pubData.ds.id}`).set(bearer(pub.token))).body.data.name).toBe(pubData.ds.name);
  });

  test("Row-Level Security hides a personal workspace's rows from another tenant context", async () => {
    const rows = await withTenant(org.organizationId, (tx) => tx.dataset.findMany({ where: { id: pubData.ds.id } }));
    expect(rows.length).toBe(0);
  });

  test("a Public user's token cannot be pointed at a Provider organisation", async () => {
    const res = await request(app).post("/api/v1/auth/login").send({ email: pub.email, password: PASSWORD, organizationId: org.organizationId });
    expect(res.status).toBe(403);
  });
});

describe("one person with both Public and Provider access", () => {
  test("sign-in lists both, labelled by kind, and each choice opens the right workspace", async () => {
    const p = await registerPublic("Both");
    const org = await registerOrg("Hospital");
    expect((await inviteAs(org.token, p.email, "ANALYST")).status).toBe(201);
    const login = await request(app).post("/api/v1/auth/login").send({ email: p.email, password: PASSWORD });
    expect(login.body.data.memberships.map((m) => m.kind).sort()).toEqual(["PERSONAL", "PROVIDER"]);
    const intoOrg = await request(app).post("/api/v1/auth/login").send({ email: p.email, password: PASSWORD, organizationId: org.organizationId });
    expect(intoOrg.body.data.organization.kind).toBe("PROVIDER");
    expect(intoOrg.body.data.role).toBe("ANALYST");
    const intoPersonal = await request(app).post("/api/v1/auth/login").send({ email: p.email, password: PASSWORD, organizationId: p.workspaceId });
    expect(intoPersonal.body.data.organization.kind).toBe("PERSONAL");
  });
});
