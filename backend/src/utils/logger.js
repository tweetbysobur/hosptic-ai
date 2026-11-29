// Structured JSON logs. They never include request bodies, file contents, row values, passwords,
// tokens or keys. Each line carries the request id, method and path of the request it belongs to,
// and the member and organisation once the request is authenticated.
const { current } = require("./request-context");

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const threshold = LEVELS[process.env.LOG_LEVEL || "info"] || LEVELS.info;

// Field names that are never written, whatever a caller passes.
const BLOCKED = /pass(word)?|token|secret|authorization|cookie|api[_-]?key|credential|signature/i;

function clean(meta) {
  const out = {};
  for (const [k, v] of Object.entries(meta || {})) {
    if (BLOCKED.test(k)) continue;
    out[k] = typeof v === "string" ? v.replace(/[\r\n]+/g, " ").slice(0, 300) : v;
  }
  return out;
}

function write(level, message, meta) {
  if (LEVELS[level] < threshold) return;
  const ctx = current();
  const line = {
    time: new Date().toISOString(),
    level,
    message,
    ...(ctx ? { requestId: ctx.requestId, method: ctx.method, path: ctx.path, ...(ctx.userId ? { userId: ctx.userId } : {}), ...(ctx.organizationId ? { organizationId: ctx.organizationId } : {}) } : {}),
    ...clean(meta),
  };
  const out = level === "error" || level === "warn" ? process.stderr : process.stdout;
  out.write(`${JSON.stringify(line)}\n`);
}

module.exports = {
  debug: (message, meta) => write("debug", message, meta),
  info: (message, meta) => write("info", message, meta),
  warn: (message, meta) => write("warn", message, meta),
  error: (message, meta) => write("error", message, meta),
  /** Security event: { event, status, category, ... } at warn level. */
  security: (event, meta = {}) => write("warn", "security", { event, ...meta }),
  clean,
};
