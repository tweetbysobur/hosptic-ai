// Stage 11.1: the frontend proxy's signed visitor identity, checked against the backend's verifier.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { signClientIdentity, visitorAddress, requestIdFrom } from "../../lib/api/client-identity.js";

const require = createRequire(import.meta.url);
let backend = null;
try { backend = require("../../backend/src/utils/client-identity.js"); } catch { /* backend not installed */ }
const SECRET = "k".repeat(48);
const h = (o) => new Headers(o);

test("the backend accepts what the proxy signs, for the same request only", { skip: !backend && "backend not installed" }, () => {
  const header = signClientIdentity(SECRET, { address: "203.0.113.7", method: "post", path: "/api/v1/auth/login" });
  assert.deepEqual(backend.verify(SECRET, header, { method: "POST", path: "/api/v1/auth/login" }), { ok: true, address: "203.0.113.7" });
  assert.equal(backend.verify(SECRET, header, { method: "POST", path: "/api/v1/datasets/upload" }).ok, false);
});

test("on Vercel the platform's header is used; elsewhere forwarding headers are ignored", () => {
  assert.equal(visitorAddress(h({ "x-vercel-forwarded-for": "203.0.113.7", "x-forwarded-for": "198.51.100.1" }), true), "203.0.113.7");
  assert.equal(visitorAddress(h({ "x-forwarded-for": "203.0.113.8, 10.0.0.1" }), true), "203.0.113.8");
  assert.equal(visitorAddress(h({ "x-forwarded-for": "not-an-ip" }), true), null);
  assert.equal(visitorAddress(h({ "x-forwarded-for": "203.0.113.9" }), false), "127.0.0.1");
});

test("request ids from the browser are kept only in a plain shape", () => {
  assert.equal(requestIdFrom(h({ "x-request-id": "trace-12345678" })), "trace-12345678");
  for (const bad of ["short", "has space", "x".repeat(65)]) assert.match(requestIdFrom(h({ "x-request-id": bad })), /^[0-9a-f-]{36}$/);
  assert.match(requestIdFrom(h({})), /^[0-9a-f-]{36}$/);
});
