const { AsyncLocalStorage } = require("async_hooks");
const { randomUUID } = require("crypto");

// Per-request context read by the logger, so every log line from one request carries its id
// (and, once known, the member and organisation) without passing them through every call.
const storage = new AsyncLocalStorage();

// Accepted from the frontend proxy only when it is short and plain, so a caller cannot write
// arbitrary text (line breaks, JSON) into the logs through it.
const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;

function requestContext(req, res, next) {
  const given = req.get("x-request-id");
  const id = given && REQUEST_ID.test(given) ? given : randomUUID();
  req.id = id;
  res.setHeader("X-Request-Id", id);
  storage.run({ requestId: id, method: req.method, path: req.originalUrl.split("?")[0] }, next);
}

const current = () => storage.getStore() || null;

/** Adds fields (userId, organizationId) to the current request's log context. */
function annotate(fields) {
  const store = storage.getStore();
  if (store) Object.assign(store, fields);
}

module.exports = { requestContext, current, annotate, REQUEST_ID };
