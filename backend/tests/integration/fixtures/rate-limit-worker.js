// A separate process standing in for another serverless instance: its own Node runtime and its own
// database connection, counting against the same shared limit as the test process.
require("../../setup");
const { sharedRateLimit } = require("../../../src/middleware/sharedRateLimit");
const { disconnectPrisma } = require("../../../src/db/prisma");

const [, , name, clientId, limit, windowMs, attempts] = process.argv;
const limiter = sharedRateLimit({ name, limit: Number(limit), windowMs: Number(windowMs), failClosed: true });
const res = { setHeader() {} };
(async () => {
  let allowed = 0;
  await Promise.all(Array.from({ length: Number(attempts) }, () => new Promise((resolve) => {
    limiter({ clientId, clientSource: "direct" }, res, (err) => { if (!err) allowed += 1; resolve(); });
  })));
  process.stdout.write(String(allowed));
  await disconnectPrisma();
})();
