const { env } = require("../config/env");
const { HEADER, verify } = require("../utils/client-identity");
const { AppError } = require("../utils/AppError");
const logger = require("../utils/logger");

/**
 * Sets req.clientId, the identity rate limits count against.
 *
 * - With CLIENT_SIGNING_SECRET set and a signed header from the frontend proxy: the visitor's address,
 *   after the signature, age and request binding are checked. A header that fails any check is refused.
 * - Without the header: the connecting address (req.ip, from the platform's x-forwarded-for with
 *   TRUST_PROXY=1). A direct caller is counted as itself and cannot claim another address. With
 *   REQUIRE_SIGNED_CLIENT=true such requests are refused instead.
 * - Without the secret (local development): the header is ignored.
 */
function clientIdentity(req, res, next) {
  const header = req.get(HEADER);
  if (env.CLIENT_SIGNING_SECRET && header) {
    const result = verify(env.CLIENT_SIGNING_SECRET, header, { method: req.method, path: req.originalUrl.split("?")[0] });
    if (!result.ok) {
      logger.security("client.identity_rejected", { status: 401, category: result.reason });
      return next(new AppError(401, "The request could not be verified", "INVALID_CLIENT"));
    }
    req.clientId = result.address;
    req.clientSource = "signed";
    return next();
  }
  if (env.CLIENT_SIGNING_SECRET && env.REQUIRE_SIGNED_CLIENT) {
    logger.security("client.identity_missing", { status: 401, category: "missing" });
    return next(new AppError(401, "The request could not be verified", "INVALID_CLIENT"));
  }
  req.clientId = req.ip || "unknown";
  req.clientSource = "direct";
  return next();
}

module.exports = { clientIdentity };
