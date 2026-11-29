// Stage 11.1: signed visitor identity, shared rate limits, refresh-token families, request ids and
// sanitised logs, and failures of the database, file storage and AI provider.
process.env.CLIENT_SIGNING_SECRET = "c".repeat(48);
// Security events are logged at warn level; the shared test configuration hides them.
process.env.LOG_LEVEL = "debug";
const { execFile } = require("child_process");
const { promisify } = require("util");
const path = require("path");
const jwt = require("jsonwebtoken");
const { app, request, registerOrg, registerUser, inviteAs, uploadCsv, fakeAi, PASSWORD, disconnectPrisma } = require("./helpers");
const { sign } = require("../../src/utils/client-identity");
const { sharedRateLimit, cleanupExpired } = require("../../src/middleware/sharedRateLimit");
const { getPrisma } = require("../../src/db/prisma");
const { env } = require("../../src/config/env");
const { setStorageForTesting, getStorage } = require("../../src/storage");
const { setZaiClientForTesting } = require("../../src/ai/zai.client");
const { withTenant, withUser } = require("../../src/db/tenant");
const { AppError } = require("../../src/utils/AppError");
const logger = require("../../src/utils/logger");

const run = promisify(execFile);
const uniq = () => Math.random().toString(36).slice(2, 10);
afterAll(async () => {
  setZaiClientForTesting(null);
  await disconnectPrisma();
});

// Captures log lines written during fn.
async function captureLogs(fn) {
  const lines = [];
  const out = process.stdout.write.bind(process.stdout);
  const err = process.stderr.write.bind(process.stderr);
  const grab = (chunk) => { for (const l of String(chunk).split("\n")) if (l.trim().startsWith("{")) lines.push(l); return true; };
  process.stdout.write = grab;
  process.stderr.write = grab;
  try { await fn(); } finally { process.stdout.write = out; process.stderr.write = err; }
  return lines.map((l) => JSON.parse(l));
}

// --------------------------------------------------------------------------- visitor identity

describe("signed visitor identity", () => {
  const signed = (address, method, url, now) => sign(env.CLIENT_SIGNING_SECRET, { address, method, path: url, now });

  test("a valid signature is accepted and identifies the visitor", async () => {
    const res = await request(app).get("/api/v1/health").set("x-hosptic-client", signed("203.0.113.10", "GET", "/api/v1/health"));
    expect(res.status).toBe(200);
  });

  test("invalid, tampered, expired, replayed or malformed identities are refused with 401", async () => {
    const good = signed("203.0.113.10", "GET", "/api/v1/health");
    const parts = good.split(".");
    const tamperedIp = [parts[0], parts[1], Buffer.from("198.51.100.1").toString("base64url"), parts[3]].join(".");
    const expired = signed("203.0.113.10", "GET", "/api/v1/health", Date.now() - 2 * 60 * 1000);
    const otherPath = signed("203.0.113.10", "GET", "/api/v1/datasets");
    const wrongKey = sign("x".repeat(48), { address: "203.0.113.10", method: "GET", path: "/api/v1/health" });
    for (const value of [tamperedIp, expired, otherPath, wrongKey, "v1.garbage", "v1.1.2.3"]) {
      const res = await request(app).get("/api/v1/health").set("x-hosptic-client", value);
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe("INVALID_CLIENT");
    }
  });

  test("unsigned requests are counted by their own connecting address", async () => {
    expect((await request(app).get("/api/v1/health")).status).toBe(200);
  });

  test("forwarding headers a caller sets are not trusted as identity", async () => {
    const res = await request(app).get("/api/v1/health").set("x-forwarded-for", "203.0.113.99").set("x-vercel-forwarded-for", "203.0.113.98");
    expect(res.status).toBe(200);
  });
});

// --------------------------------------------------------------------------- shared rate limits

function runLimiter(limiter, clientId) {
  return new Promise((resolve) => {
    const headers = {};
    limiter({ clientId, clientSource: "direct" }, { setHeader: (k, v) => { headers[k] = v; } }, (err) => resolve({ err, headers }));
  });
}

describe("shared rate limits", () => {
  test("each client has its own allowance", async () => {
    const limiter = sharedRateLimit({ name: `t-${uniq()}`, limit: 3, windowMs: 60000 });
    const a = [];
    for (let i = 0; i < 4; i += 1) a.push((await runLimiter(limiter, "client-a")).err?.status || 200);
    const b = (await runLimiter(limiter, "client-b")).err?.status || 200;
    expect(a).toEqual([200, 200, 200, 429]);
    expect(b).toBe(200);
  });

  test("concurrent requests cannot pass the limit", async () => {
    const limiter = sharedRateLimit({ name: `t-${uniq()}`, limit: 10, windowMs: 60000 });
    const results = await Promise.all(Array.from({ length: 40 }, () => runLimiter(limiter, "burst")));
    expect(results.filter((r) => !r.err).length).toBe(10);
    expect(results.filter((r) => r.err && r.err.status === 429).length).toBe(30);
  });

  test("two independent processes share one total", async () => {
    const name = `t-${uniq()}`;
    const worker = path.join(__dirname, "fixtures", "rate-limit-worker.js");
    const [one, two] = await Promise.all([1, 2].map(() => run(process.execPath, [worker, name, "shared-client", "20", "60000", "15"], { cwd: path.join(__dirname, "../.."), env: process.env })));
    expect(Number(one.stdout) + Number(two.stdout)).toBe(20);
  }, 60000);

  test("a new window starts a new allowance", async () => {
    const limiter = sharedRateLimit({ name: `t-${uniq()}`, limit: 1, windowMs: 1500 });
    await new Promise((r) => setTimeout(r, 1500 - (Date.now() % 1500) + 50));
    expect((await runLimiter(limiter, "w")).err).toBeUndefined();
    expect((await runLimiter(limiter, "w")).err.status).toBe(429);
    await new Promise((r) => setTimeout(r, 1600));
    expect((await runLimiter(limiter, "w")).err).toBeUndefined();
  });

  test("expired counters are removed by the cleanup, live ones are kept", async () => {
    const prisma = getPrisma();
    const old = `old-${uniq()}`;
    const live = `live-${uniq()}`;
    await prisma.rateLimitCounter.createMany({ data: [{ key: old, count: 5, expiresAt: new Date(Date.now() - 10 * 60 * 1000) }, { key: live, count: 1, expiresAt: new Date(Date.now() + 60000) }] });
    await cleanupExpired(prisma);
    expect(await prisma.rateLimitCounter.findUnique({ where: { key: old } })).toBeNull();
    expect(await prisma.rateLimitCounter.findUnique({ where: { key: live } })).not.toBeNull();
  });

  test("counters store only hashes, never the client address", async () => {
    const limiter = sharedRateLimit({ name: `t-${uniq()}`, limit: 5, windowMs: 60000 });
    await runLimiter(limiter, "203.0.113.55");
    const rows = await getPrisma().$queryRaw`SELECT key FROM "RateLimitCounter" WHERE key LIKE '%203.0.113.55%'`;
    expect(rows.length).toBe(0);
  });

  test("when the counter store is down, sign-in fails closed and other policies fail open", async () => {
    const spy = jest.spyOn(getPrisma(), "$queryRaw").mockRejectedValue(Object.assign(new Error("connect ECONNREFUSED"), { code: "P1001" }));
    try {
      const closed = await runLimiter(sharedRateLimit({ name: "auth-down", limit: 5, windowMs: 60000, failClosed: true }), "x");
      const open = await runLimiter(sharedRateLimit({ name: "other-down", limit: 5, windowMs: 60000, failClosed: false }), "x");
      expect(closed.err.status).toBe(503);
      expect(open.err).toBeUndefined();
      const login = await request(app).post("/api/v1/auth/login").send({ email: "nobody@example.test", password: PASSWORD });
      expect(login.status).toBe(503);
      expect(JSON.stringify(login.body)).not.toMatch(/ECONNREFUSED|P1001/);
    } finally {
      spy.mockRestore();
    }
  });

  test("the sign-in route enforces the shared limit per signed visitor", async () => {
    const before = env.AUTH_RATE_LIMIT_MAX;
    expect(before).toBeGreaterThan(0);
    const address = `198.51.100.${Math.floor(Math.random() * 200) + 1}`;
    // The test configuration allows many attempts; count three and check the counter moved by three.
    for (let i = 0; i < 3; i += 1) {
      const res = await request(app).post("/api/v1/auth/login").set("x-hosptic-client", sign(env.CLIENT_SIGNING_SECRET, { address, method: "POST", path: "/api/v1/auth/login" })).send({ email: "nobody@example.test", password: PASSWORD });
      expect(res.status).toBe(401);
      expect(res.headers.ratelimit).toMatch(new RegExp(`remaining=${before - i - 1}`));
    }
  });
});

// --------------------------------------------------------------------------- refresh families

function jar(res) {
  const pairs = (res.headers["set-cookie"] || []).map((c) => c.split(";")[0]).filter((c) => !c.endsWith("="));
  const get = (n) => pairs.find((p) => p.startsWith(`${n}=`))?.split("=")[1];
  return { cookie: pairs.join("; "), csrf: get("csrf_token"), refresh: get("refresh_token") };
}
const refreshWith = (j) => request(app).post("/api/v1/auth/refresh").set("Cookie", j.cookie).set("X-CSRF-Token", j.csrf);
const signIn = async (email, organizationId) => jar(await request(app).post("/api/v1/auth/login").send({ email, password: PASSWORD, ...(organizationId ? { organizationId } : {}) }));
const ageRotation = (userId, refreshToken) => withUser(userId, (tx) => tx.refreshToken.updateMany({ where: { tokenHash: require("../../src/utils/security").sha256(refreshToken) }, data: { rotatedAt: new Date(Date.now() - 60 * 1000) } }));

describe("refresh-token rotation and reuse detection", () => {
  let org;
  beforeAll(async () => { org = await registerOrg("Family"); });

  test("a refresh rotates the token and keeps working", async () => {
    const first = await signIn(org.email);
    const r1 = await refreshWith(first);
    expect(r1.status).toBe(200);
    const second = jar(r1);
    expect(second.refresh).not.toBe(first.refresh);
    expect((await refreshWith(second)).status).toBe(200);
  });

  test("reusing a rotated token revokes its sign-in, but not the user's other sign-ins", async () => {
    const stolen = await signIn(org.email);
    const other = await signIn(org.email);
    const rotated = jar(await refreshWith(stolen));
    await ageRotation(org.userId, stolen.refresh);
    const logs = await captureLogs(async () => { expect((await refreshWith(stolen)).status).toBe(401); });
    expect(logs.some((l) => l.event === "auth.refresh_reuse")).toBe(true);
    expect((await refreshWith(rotated)).status).toBe(401);
    expect((await refreshWith(other)).status).toBe(200);
  });

  test("a duplicate refresh within seconds is refused without signing the person out", async () => {
    const s = await signIn(org.email);
    const next = jar(await refreshWith(s));
    expect((await refreshWith(s)).status).toBe(401);
    expect((await refreshWith(next)).status).toBe(200);
  });

  test("concurrent refreshes of one token: exactly one wins and the session stays valid", async () => {
    const s = await signIn(org.email);
    const results = await Promise.all(Array.from({ length: 5 }, () => refreshWith(s)));
    const winners = results.filter((r) => r.status === 200);
    expect(winners.length).toBe(1);
    expect(results.filter((r) => r.status === 401).length).toBe(4);
    expect((await refreshWith(jar(winners[0]))).status).toBe(200);
  });

  test("the chosen organisation survives rotation", async () => {
    const twin = await registerUser("Twin");
    const other = await registerOrg("Other");
    await inviteAs(other.token, twin.email, "VIEWER");
    const s = await signIn(twin.email, other.organizationId);
    const r = await refreshWith(jar(await refreshWith(s)));
    const me = await request(app).get("/api/v1/auth/me").set("Authorization", `Bearer ${r.body.data.accessToken}`);
    expect(me.body.data.organization.id).toBe(other.organizationId);
  });

  test("expired and tampered refresh tokens are refused", async () => {
    const s = await signIn(org.email);
    const payload = jwt.decode(s.refresh);
    const expired = jwt.sign({ ...payload, exp: Math.floor(Date.now() / 1000) - 10 }, env.JWT_REFRESH_SECRET, { algorithm: "HS256" });
    const tampered = `${s.refresh.split(".").slice(0, 2).join(".")}.${"A".repeat(43)}`;
    for (const token of [expired, tampered]) {
      const res = await request(app).post("/api/v1/auth/refresh").set("Cookie", `refresh_token=${token}; csrf_token=x`).set("X-CSRF-Token", "x");
      expect(res.status).toBe(401);
    }
  });

  test("sign-out ends that sign-in only", async () => {
    const a = await signIn(org.email);
    const b = await signIn(org.email);
    const out = await request(app).post("/api/v1/auth/logout").set("Cookie", a.cookie).set("X-CSRF-Token", a.csrf);
    expect(out.status).toBe(200);
    expect((await refreshWith(a)).status).toBe(401);
    expect((await refreshWith(b)).status).toBe(200);
  });

  test("a suspended member cannot refresh, and the sign-in is revoked", async () => {
    const member = await registerUser("Member");
    await inviteAs(org.token, member.email, "ANALYST");
    const s = await signIn(member.email, org.organizationId);
    const list = await request(app).get("/api/v1/organization/members").set("Authorization", `Bearer ${org.token}`);
    const row = (list.body.data.items || list.body.data).find((m) => m.user.email === member.email);
    await request(app).patch(`/api/v1/organization/members/${row.id}`).set("Authorization", `Bearer ${org.token}`).send({ status: "SUSPENDED" });
    expect((await refreshWith(s)).status).toBe(401);
    await request(app).patch(`/api/v1/organization/members/${row.id}`).set("Authorization", `Bearer ${org.token}`).send({ status: "ACTIVE" });
    expect((await refreshWith(s)).status).toBe(401);
  });
});

// --------------------------------------------------------------------------- request ids and logs

describe("request ids and logs", () => {
  test("every response carries a request id; a clean one from the proxy is kept, others replaced", async () => {
    const generated = await request(app).get("/api/v1/health");
    expect(generated.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
    const kept = await request(app).get("/api/v1/health").set("X-Request-Id", "proxy-abc12345");
    expect(kept.headers["x-request-id"]).toBe("proxy-abc12345");
    for (const bad of ["short", "has space here", "x".repeat(65), "inject\",\"level\":\"info"]) {
      const res = await request(app).get("/api/v1/health").set("X-Request-Id", bad);
      expect(res.headers["x-request-id"]).not.toBe(bad);
    }
  });

  test("a failed sign-in is logged with its request id and without the email or password", async () => {
    const email = `nobody-${uniq()}@example.test`;
    let res;
    const logs = await captureLogs(async () => {
      res = await request(app).post("/api/v1/auth/login").set("X-Request-Id", "trace-login-0001").send({ email, password: "Secret-pass-999" });
    });
    expect(res.status).toBe(401);
    const event = logs.find((l) => l.event === "auth.login_failed");
    expect(event).toMatchObject({ requestId: "trace-login-0001", status: 401, path: "/api/v1/auth/login" });
    const text = JSON.stringify(logs);
    expect(text).not.toContain(email);
    expect(text).not.toContain("Secret-pass-999");
  });

  test("permission denials, invalid tokens and cross-organisation reads are logged with ids", async () => {
    const a = await registerOrg("LogA");
    const b = await registerOrg("LogB");
    const viewer = await registerUser("Viewer");
    await inviteAs(a.token, viewer.email, "VIEWER");
    const viewerToken = (await request(app).post("/api/v1/auth/login").send({ email: viewer.email, password: PASSWORD, organizationId: a.organizationId })).body.data.accessToken;
    const ds = (await uploadCsv(b.token)).body.data;
    const logs = await captureLogs(async () => {
      await request(app).post("/api/v1/datasets/upload").set("Authorization", `Bearer ${viewerToken}`).attach("file", Buffer.from("a,b\n1,2"), "x.csv");
      await request(app).get("/api/v1/datasets").set("Authorization", "Bearer not-a-token");
      await request(app).get(`/api/v1/datasets/${ds.id}`).set("Authorization", `Bearer ${a.token}`);
    });
    const events = logs.filter((l) => l.message === "security").map((l) => l.event);
    expect(events).toEqual(expect.arrayContaining(["access.denied", "auth.unauthorized", "access.not_found"]));
    const denied = logs.find((l) => l.event === "access.denied");
    expect(denied.userId).toBe(viewer.userId);
    expect(denied.organizationId).toBe(a.organizationId);
    expect(logs.every((l) => l.requestId)).toBe(true);
  });

  test("the logger drops secret-looking fields and strips line breaks", async () => {
    const logs = await captureLogs(async () => {
      logger.warn("test", { password: "p", accessToken: "t", refresh_token: "r", apiKey: "k", authorization: "a", note: "line\nbreak" });
    });
    expect(logs[0]).toMatchObject({ message: "test", note: "line break" });
    for (const k of ["password", "accessToken", "refresh_token", "apiKey", "authorization"]) expect(logs[0][k]).toBeUndefined();
  });
});

// --------------------------------------------------------------------------- failures

describe("database failures", () => {
  test("unreachable database, pool exhaustion and timeouts answer 503 with no internals", async () => {
    const org = await registerOrg("DbDown");
    for (const failure of [
      Object.assign(new Error("Can't reach database server at db.internal:5432 password=x"), { code: "P1001" }),
      Object.assign(new Error("Timed out fetching a new connection from the connection pool"), { code: "P2024" }),
      Object.assign(new Error("Operation timed out"), { code: "P1008" }),
    ]) {
      const spy = jest.spyOn(getPrisma(), "$transaction").mockRejectedValueOnce(failure);
      const res = await request(app).get("/api/v1/datasets").set("Authorization", `Bearer ${org.token}`);
      spy.mockRestore();
      expect(res.status).toBe(503);
      expect(JSON.stringify(res.body)).not.toMatch(/db\.internal|password|pool|5432/);
    }
  });

  test("a failed upload transaction leaves no dataset and removes the stored file", async () => {
    const org = await registerOrg("TxFail");
    const removed = [];
    const real = getStorage();
    setStorageForTesting({ put: (k, b) => real.put(k, b), remove: async (k) => { removed.push(k); return real.remove(k); }, get: (k) => real.get(k), signedUrl: () => { throw new Error("n/a"); } });
    // The first transaction is the authentication lookup; the second is the upload's own write.
    const prisma = getPrisma();
    const original = prisma.$transaction.bind(prisma);
    let calls = 0;
    const spy = jest.spyOn(prisma, "$transaction").mockImplementation((...args) => (++calls === 2 ? Promise.reject(new Error("transaction aborted")) : original(...args)));
    try {
      const res = await request(app).post("/api/v1/datasets/upload").set("Authorization", `Bearer ${org.token}`).attach("file", Buffer.from("Ward,Days\nA,3\nB,4"), "stay.csv");
      expect(res.status).toBe(500);
      expect(removed.length).toBe(1);
    } finally {
      spy.mockRestore();
      setStorageForTesting(null);
    }
    const list = await request(app).get("/api/v1/datasets").set("Authorization", `Bearer ${org.token}`);
    expect(list.body.data.items.length).toBe(0);
  });
});

describe("file storage failures", () => {
  test("a failed upload to storage creates no dataset record", async () => {
    const org = await registerOrg("R2Put");
    setStorageForTesting({ put: async () => { throw Object.assign(new Error("connect ETIMEDOUT r2.internal"), { name: "TimeoutError" }); }, remove: async () => {}, get: async () => { throw new Error("x"); } });
    try {
      const res = await request(app).post("/api/v1/datasets/upload").set("Authorization", `Bearer ${org.token}`).attach("file", Buffer.from("Ward,Days\nA,3\nB,4"), "stay.csv");
      expect(res.status).toBe(500);
      expect(JSON.stringify(res.body)).not.toMatch(/r2\.internal|ETIMEDOUT/);
    } finally {
      setStorageForTesting(null);
    }
    const list = await request(app).get("/api/v1/datasets").set("Authorization", `Bearer ${org.token}`);
    expect(list.body.data.items.length).toBe(0);
  });

  test("failed download links and missing files return safe errors", async () => {
    const org = await registerOrg("R2Get");
    const ds = (await uploadCsv(org.token)).body.data;
    const real = getStorage();
    setStorageForTesting({ ...real, put: real.put.bind(real), remove: real.remove.bind(real), get: async () => { throw Object.assign(new Error("NoSuchKey: organizations/x/datasets/y"), { name: "NoSuchKey" }); }, signedUrl: async () => { throw new Error("signing failed for bucket hosptic-private"); } });
    try {
      const link = await request(app).get(`/api/v1/datasets/${ds.id}/download`).set("Authorization", `Bearer ${org.token}`);
      expect(link.status).toBeGreaterThanOrEqual(500);
      expect(JSON.stringify(link.body)).not.toMatch(/bucket|hosptic-private|organizations\//);
      const preview = await request(app).get(`/api/v1/datasets/${ds.id}/preview`).set("Authorization", `Bearer ${org.token}`);
      expect(preview.status).toBeGreaterThanOrEqual(400);
      expect(JSON.stringify(preview.body)).not.toMatch(/NoSuchKey|organizations\//);
    } finally {
      setStorageForTesting(null);
    }
  });
});

describe("AI provider failures", () => {
  const TTEST = { intent: { analysisType: "INDEPENDENT_T_TEST", variables: { outcome: "Days", group: "Ward" }, rationale: "Two wards" }, interpretation: "Ward B stays were longer than ward A stays. The difference is statistically significant. Welch's test was used." };

  test.each([
    ["timeout", () => { throw new AppError(502, "The AI service is unavailable. Try again later.", "AI_UNAVAILABLE"); }],
    ["rate limited", () => { throw new AppError(502, "The AI service rejected the request", "AI_UNAVAILABLE"); }],
    ["invalid response", () => { throw new AppError(502, "AI service returned malformed JSON", "AI_INVALID_RESPONSE"); }],
  ])("%s while choosing the method: recorded as FAILED, no result shown, retry reuses the same analysis", async (_, failing) => {
    const org = await registerOrg("AiDown");
    const ds = (await uploadCsv(org.token)).body.data;
    setZaiClientForTesting({ completeJson: async () => failing() });
    const res = await request(app).post("/api/v1/analysis").set("Authorization", `Bearer ${org.token}`).send({ datasetId: ds.id, question: "Do days differ by ward?" });
    expect(res.body.data.status).toBe("FAILED");
    expect(res.body.data.results).toBeNull();
    expect(res.body.data.interpretation).toBeNull();
    expect(res.body.data.errorMessage).toBeTruthy();
    setZaiClientForTesting(fakeAi(TTEST));
    const retried = await request(app).post(`/api/v1/analysis/${res.body.data.id}/retry`).set("Authorization", `Bearer ${org.token}`);
    expect(retried.body.data.id).toBe(res.body.data.id);
    expect(retried.body.data.status).toBe("COMPLETED");
    const list = await request(app).get("/api/v1/analysis").set("Authorization", `Bearer ${org.token}`);
    expect(list.body.data.meta.total).toBe(1);
  });

  test("a malformed explanation keeps the computed results and shows no explanation", async () => {
    const org = await registerOrg("AiBad");
    const ds = (await uploadCsv(org.token)).body.data;
    setZaiClientForTesting({ completeJson: async ({ system }) => (system.includes("statistical method selector") ? TTEST.intent : { wrong: "shape" }) });
    const res = await request(app).post("/api/v1/analysis").set("Authorization", `Bearer ${org.token}`).send({ datasetId: ds.id, question: "Do days differ by ward?" });
    expect(res.body.data.status).toBe("COMPLETED");
    expect(res.body.data.results.pValue).toEqual(expect.any(Number));
    expect(res.body.data.interpretation).toBeNull();
    expect(res.body.data.methodology.interpretationCheck.passed).toBe(false);
  });

  test("earlier successful analyses stay readable while the provider is down", async () => {
    const org = await registerOrg("AiKeep");
    const ds = (await uploadCsv(org.token)).body.data;
    setZaiClientForTesting(fakeAi(TTEST));
    const ok = (await request(app).post("/api/v1/analysis").set("Authorization", `Bearer ${org.token}`).send({ datasetId: ds.id, question: "Do days differ by ward?" })).body.data;
    setZaiClientForTesting({ completeJson: async () => { throw new AppError(502, "The AI service is unavailable. Try again later.", "AI_UNAVAILABLE"); } });
    const again = await request(app).get(`/api/v1/analysis/${ok.id}`).set("Authorization", `Bearer ${org.token}`);
    expect(again.body.data.status).toBe("COMPLETED");
    expect(again.body.data.interpretation).toBe(ok.interpretation);
  });
});
