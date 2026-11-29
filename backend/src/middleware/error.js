const { ZodError } = require("zod");
const { AppError } = require("../utils/AppError");
const logger = require("../utils/logger");

function notFoundHandler(req, res) {
  res.status(404).json({ success: false, error: { code: "NOT_FOUND", message: "Route not found" } });
}

// Prisma codes for an unreachable or exhausted database: answered with 503 so clients retry later.
const DB_UNAVAILABLE = new Set(["P1001", "P1002", "P1008", "P1017", "P2024", "P2034"]);
const isDbUnavailable = (err) =>
  Boolean(err && (DB_UNAVAILABLE.has(err.code) || err.name === "PrismaClientInitializationError" || err.name === "PrismaClientRustPanicError"));

// Security-relevant refusals, logged with a category and never with request bodies.
function securityEvent(req, err) {
  const path = req.originalUrl.split("?")[0];
  let event = null;
  if (err.status === 401) event = path.endsWith("/auth/login") ? "auth.login_failed" : "auth.unauthorized";
  else if (err.status === 403) event = err.code === "CSRF_FAILED" ? "auth.csrf_failed" : "access.denied";
  // Records in another organisation answer 404, exactly like missing ones, so both are logged.
  else if (err.status === 404 && req.auth) event = "access.not_found";
  else if ((err.status === 413 || err.status === 422 || err.status === 400) && /\/datasets\/upload$/.test(path)) event = "upload.rejected";
  if (event) logger.security(event, { status: err.status, category: err.code });
}

// Central error handler. Internal messages and stack traces are never returned to clients, and
// unexpected errors are logged by category only: database messages can contain the values involved.
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err instanceof AppError) {
    securityEvent(req, err);
    return res.status(err.status).json({
      success: false,
      error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) },
    });
  }
  if (err instanceof ZodError) {
    return res.status(400).json({
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: "Request validation failed",
        details: err.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
      },
    });
  }
  if (err && err.code === "P2002") {
    return res.status(409).json({ success: false, error: { code: "CONFLICT", message: "A record with this value already exists" } });
  }
  if (err && err.code === "LIMIT_FILE_SIZE") {
    securityEvent(req, { status: 413, code: "FILE_TOO_LARGE" });
    return res.status(413).json({ success: false, error: { code: "FILE_TOO_LARGE", message: "The uploaded file is too large" } });
  }
  if (err && err.type === "entity.too.large") {
    return res.status(413).json({ success: false, error: { code: "PAYLOAD_TOO_LARGE", message: "The request body is too large" } });
  }
  if (err && err.type === "entity.parse.failed") {
    return res.status(400).json({ success: false, error: { code: "BAD_REQUEST", message: "Invalid JSON body" } });
  }
  if (isDbUnavailable(err)) {
    logger.error("database.unavailable", { status: 503, category: err.code || err.name });
    return res.status(503).json({ success: false, error: { code: "SERVICE_UNAVAILABLE", message: "The service is temporarily unavailable. Try again shortly." } });
  }
  logger.error("unhandled_error", { status: 500, category: (err && (err.code || err.name)) || "unknown" });
  return res.status(500).json({ success: false, error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred" } });
}

module.exports = { notFoundHandler, errorHandler, isDbUnavailable };
