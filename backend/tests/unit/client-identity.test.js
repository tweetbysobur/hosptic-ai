// Stage 11.1: the visitor identity the frontend proxy signs and the backend verifies.
const { sign, verify } = require("../../src/utils/client-identity");

const SECRET = "s".repeat(48);
const req = { method: "POST", path: "/api/v1/auth/login" };
const now = Date.UTC(2026, 10, 30, 12, 0, 0);

test("a valid signed identity is accepted", () => {
  const h = sign(SECRET, { address: "203.0.113.7", ...req, now });
  expect(verify(SECRET, h, { ...req, now: now + 5000 })).toEqual({ ok: true, address: "203.0.113.7" });
  const v6 = sign(SECRET, { address: "2001:db8::1", ...req, now });
  expect(verify(SECRET, v6, { ...req, now }).address).toBe("2001:db8::1");
});

test("a wrong secret or an edited signature is refused", () => {
  const h = sign(SECRET, { address: "203.0.113.7", ...req, now });
  expect(verify("t".repeat(48), h, { ...req, now }).reason).toBe("signature");
  const parts = h.split(".");
  parts[3] = parts[3].slice(0, -2) + (parts[3].endsWith("AA") ? "BB" : "AA");
  expect(verify(SECRET, parts.join("."), { ...req, now }).reason).toBe("signature");
});

test("a changed address is detected", () => {
  const parts = sign(SECRET, { address: "203.0.113.7", ...req, now }).split(".");
  parts[2] = Buffer.from("198.51.100.9").toString("base64url");
  expect(verify(SECRET, parts.join("."), { ...req, now }).reason).toBe("signature");
});

test("a header made for one request does not work for another", () => {
  const h = sign(SECRET, { address: "203.0.113.7", ...req, now });
  expect(verify(SECRET, h, { method: "POST", path: "/api/v1/auth/register", now }).reason).toBe("signature");
  expect(verify(SECRET, h, { method: "GET", path: req.path, now }).reason).toBe("signature");
});

test("old headers and headers from the future are refused (replay window)", () => {
  const h = sign(SECRET, { address: "203.0.113.7", ...req, now });
  expect(verify(SECRET, h, { ...req, now: now + 60 * 1000 }).ok).toBe(true);
  expect(verify(SECRET, h, { ...req, now: now + 61 * 1000 }).reason).toBe("expired");
  expect(verify(SECRET, h, { ...req, now: now - 6 * 1000 }).reason).toBe("expired");
});

test("malformed values are refused without throwing", () => {
  const good = sign(SECRET, { address: "203.0.113.7", ...req, now });
  for (const bad of [undefined, "", "v1", "v2." + good.slice(3), good + ".x", "v1.abc.x.y", "v1.1.a b.c", "x".repeat(400), good.replace(/\.[^.]+$/, ".short")]) {
    expect(verify(SECRET, bad, { ...req, now }).ok).toBe(false);
  }
});

test("a signed value that is not an IP address is refused", () => {
  const h = sign(SECRET, { address: "not-an-ip", ...req, now });
  expect(verify(SECRET, h, { ...req, now }).reason).toBe("address");
});
