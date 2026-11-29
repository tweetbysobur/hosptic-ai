const { getPrisma } = require("../db/prisma");
const { sha256 } = require("../utils/security");
const { AppError } = require("../utils/AppError");
const logger = require("../utils/logger");

// Rate limits kept in PostgreSQL, so every serverless instance counts against the same totals.
// Fixed windows: one row per policy, client and window, incremented with a single atomic upsert
// (INSERT ... ON CONFLICT DO UPDATE ... RETURNING), so concurrent requests can never both read the
// same count. A client can make at most `limit` requests per window; across a window boundary that
// is up to twice the limit in a short burst, which these policies accept.

const CLEANUP_CHANCE = 0.01; // about one request in a hundred removes up to 500 expired rows
let random = Math.random;

async function cleanupExpired(prisma) {
  await prisma.$executeRaw`DELETE FROM "RateLimitCounter" WHERE ctid IN (SELECT ctid FROM "RateLimitCounter" WHERE "expiresAt" < now() - interval '1 minute' LIMIT 500)`;
}

/**
 * name: policy name, part of the key. limit: requests per window. failClosed: true refuses requests
 * when the counter store cannot be reached (used for sign-in), false lets them through and logs it.
 */
function sharedRateLimit({ name, limit, windowMs, failClosed = true }) {
  return async function sharedRateLimitMiddleware(req, res, next) {
    const now = Date.now();
    const windowStart = Math.floor(now / windowMs) * windowMs;
    const resetSeconds = Math.max(1, Math.ceil((windowStart + windowMs - now) / 1000));
    const key = sha256(`${name}|${req.clientId || "unknown"}|${windowStart}`);
    const prisma = getPrisma();
    let count;
    try {
      const rows = await prisma.$queryRaw`
        INSERT INTO "RateLimitCounter" ("key", "count", "expiresAt")
        VALUES (${key}, 1, ${new Date(windowStart + windowMs)})
        ON CONFLICT ("key") DO UPDATE SET "count" = "RateLimitCounter"."count" + 1
        RETURNING "count"`;
      count = Number(rows[0].count);
    } catch (err) {
      logger.error("rate_limit.store_unavailable", { policy: name, category: (err && (err.code || err.name)) || "unknown" });
      if (failClosed) return next(new AppError(503, "This service is temporarily unavailable. Try again shortly", "SERVICE_UNAVAILABLE"));
      return next();
    }
    if (random() < CLEANUP_CHANCE) cleanupExpired(prisma).catch((err) => logger.warn("rate_limit.cleanup_failed", { category: err && (err.code || err.name) }));
    res.setHeader("RateLimit-Policy", `${limit};w=${Math.round(windowMs / 1000)}`);
    res.setHeader("RateLimit", `limit=${limit}, remaining=${Math.max(0, limit - count)}, reset=${resetSeconds}`);
    if (count > limit) {
      res.setHeader("Retry-After", String(resetSeconds));
      logger.security("rate_limit.exceeded", { status: 429, policy: name, category: req.clientSource || "direct" });
      return next(new AppError(429, "Too many requests, try again later", "RATE_LIMITED"));
    }
    return next();
  };
}

module.exports = { sharedRateLimit, cleanupExpired, setRandomForTesting: (fn) => { random = fn || Math.random; } };
