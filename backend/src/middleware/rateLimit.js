const rateLimit = require("express-rate-limit");
const { env } = require("../config/env");
const { sharedRateLimit } = require("./sharedRateLimit");

const message = { success: false, error: { code: "RATE_LIMITED", message: "Too many requests, try again later" } };

// General API limit. Kept in each instance's memory: it only caps runaway clients, and storing it
// in the database would add a write to every request. Counted per verified visitor (req.clientId).
const apiLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.RATE_LIMIT_MAX,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  keyGenerator: (req) => req.clientId || req.ip,
  validate: { keyGeneratorIpFallback: false },
  message,
});

// Sign-in, registration and session refresh share one counter per visitor, as before (20 per
// 15 minutes by default), now in the database so every instance enforces the same total. If the
// counter store is unreachable these requests are refused rather than left unprotected.
const authLimiter = sharedRateLimit({ name: "auth", limit: env.AUTH_RATE_LIMIT_MAX, windowMs: env.RATE_LIMIT_WINDOW_MS, failClosed: true });

module.exports = { apiLimiter, authLimiter };
