// Server-only: signs the visitor's address for the backend. Same format as
// backend/src/utils/client-identity.js, which verifies it. The secret (CLIENT_SIGNING_SECRET) is read
// only in the route handler and never reaches browser code.
import { createHmac, randomUUID } from "node:crypto";
import { isIP } from "node:net";

export const CLIENT_HEADER = "x-hosptic-client";

export function signClientIdentity(secret, { address, method, path, now = Date.now() }) {
  const seconds = Math.floor(now / 1000);
  const text = ["hosptic-client-v1", seconds, address, String(method).toUpperCase(), path].join("\n");
  const mac = createHmac("sha256", secret).update(text).digest("base64url");
  return ["v1", seconds, Buffer.from(address, "utf8").toString("base64url"), mac].join(".");
}

/**
 * The visitor's address as the hosting platform reports it. On Vercel, x-vercel-forwarded-for is set
 * by the platform and stays correct even behind another proxy, and x-forwarded-for is overwritten by
 * the platform, so neither can be supplied by the browser. Elsewhere (local development) forwarding
 * headers could come from anyone, so they are ignored and the visitor is "local".
 */
export function visitorAddress(headers, onVercel = Boolean(process.env.VERCEL)) {
  if (!onVercel) return "127.0.0.1";
  for (const name of ["x-vercel-forwarded-for", "x-forwarded-for", "x-real-ip"]) {
    const first = String(headers.get(name) || "").split(",")[0].trim();
    if (isIP(first)) return first;
  }
  return null;
}

// Request ids accepted from the browser only in the same plain shape the backend accepts.
const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;
export function requestIdFrom(headers) {
  const given = headers.get("x-request-id");
  return given && REQUEST_ID.test(given) ? given : randomUUID();
}
