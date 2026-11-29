// Stage 11 security checks: refresh keeps the chosen organisation, and related session rules.
const { app, request, registerOrg, registerUser, inviteAs, PASSWORD, disconnectPrisma } = require("./helpers");

afterAll(async () => {
  await disconnectPrisma();
});

// Cookies from a response, as "name=value" pairs, and the CSRF value to echo.
function cookieJar(res) {
  const set = res.headers["set-cookie"] || [];
  const pairs = set.map((c) => c.split(";")[0]).filter((c) => !c.endsWith("="));
  const csrf = pairs.find((p) => p.startsWith("csrf_token="))?.split("=")[1];
  return { cookie: pairs.join("; "), csrf };
}

describe("session refresh", () => {
  test("a refreshed session stays in the organisation the member chose", async () => {
    const own = await registerUser("Twin");              // first (oldest) membership: own organisation
    const other = await registerOrg("Chosen");
    expect((await inviteAs(other.token, own.email, "ANALYST")).status).toBe(201);

    const login = await request(app).post("/api/v1/auth/login").send({ email: own.email, password: PASSWORD, organizationId: other.organizationId });
    expect(login.status).toBe(200);
    expect(login.body.data.organization.id).toBe(other.organizationId);

    const jar = cookieJar(login);
    const refreshed = await request(app).post("/api/v1/auth/refresh").set("Cookie", jar.cookie).set("X-CSRF-Token", jar.csrf);
    expect(refreshed.status).toBe(200);
    const me = await request(app).get("/api/v1/auth/me").set("Authorization", `Bearer ${refreshed.body.data.accessToken}`);
    expect(me.body.data.organization.id).toBe(other.organizationId);
    expect(me.body.data.role).toBe("ANALYST");
  });
});

describe("refresh tokens without an organisation", () => {
  test("are refused, so they can never pick a membership on their own", async () => {
    const jwt = require("jsonwebtoken");
    const { env } = require("../../src/config/env");
    const org = await registerOrg("Legacy");
    const legacy = jwt.sign({ sub: org.userId, jti: "legacy", typ: "refresh" }, env.JWT_REFRESH_SECRET, { algorithm: "HS256", expiresIn: 600, issuer: "hosptic-ai" });
    const res = await request(app).post("/api/v1/auth/refresh").set("X-CSRF-Token", "x").set("Cookie", `refresh_token=${legacy}; csrf_token=x`);
    expect(res.status).toBe(401);
  });
});

describe("tokens and malformed requests", () => {
  const jwt = require("jsonwebtoken");
  const { env } = require("../../src/config/env");
  let org;
  beforeAll(async () => { org = await registerOrg("Edge"); });
  const sign = (payload, secret = env.JWT_SECRET, opts = {}) => jwt.sign(payload, secret, { algorithm: "HS256", issuer: "hosptic-ai", expiresIn: 600, ...opts });
  const get = (token) => request(app).get("/api/v1/datasets").set("Authorization", `Bearer ${token}`);

  test("expired, tampered, wrongly signed and wrong-type tokens are all 401", async () => {
    const expired = sign({ sub: org.userId, org: org.organizationId, typ: "access" }, env.JWT_SECRET, { expiresIn: -10 });
    const [h, p, s] = org.token.split(".");
    const tampered = `${h}.${Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p, "base64url")), org: "00000000-0000-4000-8000-000000000000" })).toString("base64url")}.${s}`;
    const foreignKey = sign({ sub: org.userId, org: org.organizationId, typ: "access" }, "x".repeat(40));
    const refreshAsAccess = sign({ sub: org.userId, org: org.organizationId, typ: "refresh" }, env.JWT_SECRET);
    const none = `${Buffer.from('{"alg":"none"}').toString("base64url")}.${p}.`;
    for (const t of [expired, tampered, foreignKey, refreshAsAccess, none, "not-a-token"]) {
      const res = await get(t);
      expect(res.status).toBe(401);
    }
    expect((await get(org.token)).status).toBe(200);
  });

  test("a token for an organisation the user does not belong to is 401", async () => {
    const stranger = await registerOrg("Stranger");
    const forged = sign({ sub: org.userId, org: stranger.organizationId, typ: "access" });
    expect((await get(forged)).status).toBe(401);
  });

  test("malformed JSON, oversized bodies and bad ids fail cleanly without internals", async () => {
    const bad = await request(app).post("/api/v1/conversations").set("Authorization", `Bearer ${org.token}`).set("Content-Type", "application/json").send('{"datasetId":');
    expect(bad.status).toBe(400);
    const big = await request(app).post("/api/v1/analysis").set("Authorization", `Bearer ${org.token}`).send({ datasetId: "00000000-0000-4000-8000-000000000000", question: "x".repeat(200 * 1024) });
    expect(big.status).toBe(413);
    for (const path of ["/api/v1/datasets/not-a-uuid", "/api/v1/reports/1%27%20OR%201%3D1", "/api/v1/conversations/..%2F..%2Fetc"]) {
      const res = await request(app).get(path).set("Authorization", `Bearer ${org.token}`);
      expect([400, 404]).toContain(res.status);
    }
    for (const res of [bad, big]) {
      const text = JSON.stringify(res.body);
      expect(text).not.toMatch(/at \w+ \(|node_modules|\/home\/|prisma|SELECT |postgres/i);
    }
  });
});

describe("analyses cut off mid-run", () => {
  const { withTenant } = require("../../src/db/tenant");
  const { uploadCsv, fakeAi } = require("./helpers");
  const { setZaiClientForTesting } = require("../../src/ai/zai.client");
  afterAll(() => setZaiClientForTesting(null));

  test("can be retried once they are stale, never while they may still run", async () => {
    const org = await registerOrg("Stale");
    const ds = (await uploadCsv(org.token)).body.data;
    setZaiClientForTesting(fakeAi({ intent: { analysisType: "INDEPENDENT_T_TEST", variables: { outcome: "Days", group: "Ward" }, rationale: "Two wards" }, interpretation: "Ward B stays were longer than ward A stays. The difference is statistically significant. Welch's test was used." }));
    const created = (await request(app).post("/api/v1/analysis").set("Authorization", `Bearer ${org.token}`).send({ datasetId: ds.id, question: "Do days differ by ward?" })).body.data;
    const setState = (updatedAt) => withTenant(org.organizationId, (tx) => tx.$executeRaw`UPDATE "Analysis" SET status = 'PROCESSING', "updatedAt" = ${updatedAt} WHERE id = ${created.id}::uuid`);

    await setState(new Date());
    const early = await request(app).post(`/api/v1/analysis/${created.id}/retry`).set("Authorization", `Bearer ${org.token}`);
    expect(early.status).toBe(409);

    await setState(new Date(Date.now() - 10 * 60 * 1000));
    const late = await request(app).post(`/api/v1/analysis/${created.id}/retry`).set("Authorization", `Bearer ${org.token}`);
    expect(late.status).toBe(200);
    expect(late.body.data.status).toBe("COMPLETED");
  });
});
