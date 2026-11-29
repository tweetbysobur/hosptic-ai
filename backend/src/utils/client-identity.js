const { createHmac, timingSafeEqual } = require("crypto");
const { isIP } = require("net");

// The frontend proxy tells the backend who the visitor is. Browsers reach the backend only through
// that proxy, so without this every visitor would share the proxy's own address.
//
// Header: x-hosptic-client: v1.<unix seconds>.<base64url address>.<base64url HMAC-SHA256>
// Signed text: "hosptic-client-v1\n<seconds>\n<address>\n<METHOD>\n<path>", so a header made for one
// request cannot be moved to another method or path. It is valid for 60 seconds (5 seconds of clock
// skew allowed ahead), which bounds any replay to the same request within a minute.
const HEADER = "x-hosptic-client";
const VERSION = "v1";
const MAX_AGE_SECONDS = 60;
const MAX_SKEW_SECONDS = 5;

const b64 = (text) => Buffer.from(text, "utf8").toString("base64url");
const unb64 = (text) => Buffer.from(text, "base64url").toString("utf8");

function signedText(seconds, address, method, path) {
  return ["hosptic-client-v1", seconds, address, String(method).toUpperCase(), path].join("\n");
}

function sign(secret, { address, method, path, now = Date.now() }) {
  const seconds = Math.floor(now / 1000);
  const mac = createHmac("sha256", secret).update(signedText(seconds, address, method, path)).digest("base64url");
  return [VERSION, seconds, b64(address), mac].join(".");
}

/**
 * Checks a header value. Returns { ok: true, address } or { ok: false, reason } where reason is one
 * of malformed, expired, signature or address. Never throws.
 */
function verify(secret, value, { method, path, now = Date.now() }) {
  if (typeof value !== "string" || value.length > 300) return { ok: false, reason: "malformed" };
  const parts = value.split(".");
  if (parts.length !== 4 || parts[0] !== VERSION || !/^\d{1,12}$/.test(parts[1])) return { ok: false, reason: "malformed" };
  if (!/^[A-Za-z0-9_-]+$/.test(parts[2]) || !/^[A-Za-z0-9_-]{43}$/.test(parts[3])) return { ok: false, reason: "malformed" };
  const seconds = Number(parts[1]);
  const age = Math.floor(now / 1000) - seconds;
  if (age > MAX_AGE_SECONDS || age < -MAX_SKEW_SECONDS) return { ok: false, reason: "expired" };
  const address = unb64(parts[2]);
  const expected = createHmac("sha256", secret).update(signedText(parts[1], address, method, path)).digest();
  const given = Buffer.from(parts[3], "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, reason: "signature" };
  if (!isIP(address)) return { ok: false, reason: "address" };
  return { ok: true, address };
}

module.exports = { HEADER, sign, verify, MAX_AGE_SECONDS };
