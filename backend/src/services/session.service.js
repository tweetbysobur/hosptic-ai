const { randomUUID } = require("crypto");
const { env } = require("../config/env");
const { withUser } = require("../db/tenant");
const { signAccessToken, signRefreshToken, verifyRefreshToken } = require("../utils/tokens");
const { sha256, randomToken } = require("../utils/security");
const { unauthorized } = require("../utils/AppError");

const logger = require("../utils/logger");

// A token exchanged for a new one less than this long ago is treated as a duplicate request from
// the same browser (two tabs refreshing at once), not as theft: it is refused without revoking
// anything. After this window, presenting a rotated token revokes the whole sign-in.
const REUSE_GRACE_MS = 10 * 1000;

/** Creates a refresh token row in the given family (a new family for a new sign-in). */
async function storeRefreshToken(tx, userId, organizationId, familyId = randomUUID()) {
  const jti = randomUUID();
  const refreshToken = signRefreshToken({ userId, jti, org: organizationId });
  await tx.refreshToken.create({
    data: {
      userId,
      familyId,
      tokenHash: sha256(refreshToken),
      expiresAt: new Date(Date.now() + env.REFRESH_TOKEN_TTL_SECONDS * 1000),
    },
  });
  return refreshToken;
}

/** Issues access and refresh tokens for a user bound to one organisation. Starts a new family. */
async function issueSession(userId, organizationId) {
  const refreshToken = await withUser(userId, (tx) => storeRefreshToken(tx, userId, organizationId));
  return {
    accessToken: signAccessToken({ userId, organizationId }),
    refreshToken,
    csrfToken: randomToken(24),
  };
}

const revokeFamily = (tx, familyId) =>
  tx.refreshToken.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: new Date() } });

/**
 * Exchanges a refresh token for a new one in the same family and the same organisation.
 * - Unknown, expired, revoked or wrongly signed: 401.
 * - Already exchanged: within REUSE_GRACE_MS a duplicate (401, nothing revoked); after it a copy,
 *   so every token in its family is revoked and the person signs in again. Other sign-ins of the
 *   same user (other families) are untouched.
 * - Suspended or removed membership: 401 and the family is revoked.
 * Concurrent exchanges of one token: a conditional update lets exactly one of them win.
 */
async function rotateRefreshToken(token) {
  if (!token) throw unauthorized("Refresh token missing");
  let payload;
  try {
    payload = verifyRefreshToken(token);
  } catch {
    logger.security("auth.refresh_invalid", { status: 401, category: "signature_or_expiry" });
    throw unauthorized("Refresh token invalid or expired");
  }
  // Tokens issued before the organisation was recorded cannot say which membership they belong
  // to. Without it the lookup below would match any of the user's memberships, so they sign in again.
  if (typeof payload.org !== "string" || !payload.org) throw unauthorized("Session expired. Sign in again");
  const tokenHash = sha256(token);

  const result = await withUser(payload.sub, async (tx) => {
    const stored = await tx.refreshToken.findUnique({ where: { tokenHash } });
    if (!stored) return { status: "invalid" };
    if (stored.rotatedAt) {
      if (Date.now() - stored.rotatedAt.getTime() < REUSE_GRACE_MS) return { status: "duplicate" };
      await revokeFamily(tx, stored.familyId);
      return { status: "reuse" };
    }
    if (stored.revokedAt || stored.expiresAt < new Date()) return { status: "invalid" };
    const membership = await tx.membership.findFirst({
      where: { userId: payload.sub, organizationId: payload.org, status: "ACTIVE" },
      select: { organizationId: true },
    });
    if (!membership) {
      await revokeFamily(tx, stored.familyId);
      return { status: "inactive" };
    }
    const now = new Date();
    const claimed = await tx.refreshToken.updateMany({
      where: { id: stored.id, rotatedAt: null, revokedAt: null },
      data: { rotatedAt: now, revokedAt: now },
    });
    if (claimed.count !== 1) return { status: "duplicate" };
    const refreshToken = await storeRefreshToken(tx, payload.sub, membership.organizationId, stored.familyId);
    return { status: "ok", refreshToken, organizationId: membership.organizationId };
  });

  if (result.status === "reuse") logger.security("auth.refresh_reuse", { status: 401, userId: payload.sub, category: "family_revoked" });
  if (result.status !== "ok") throw unauthorized("Refresh token revoked or expired");
  return {
    accessToken: signAccessToken({ userId: payload.sub, organizationId: result.organizationId }),
    refreshToken: result.refreshToken,
    csrfToken: randomToken(24),
  };
}

/** Sign-out: revokes every token of this sign-in. The user's other sign-ins stay signed in. */
async function revokeRefreshToken(token) {
  if (!token) return;
  let payload;
  try {
    payload = verifyRefreshToken(token);
  } catch {
    return;
  }
  await withUser(payload.sub, async (tx) => {
    const stored = await tx.refreshToken.findUnique({ where: { tokenHash: sha256(token) }, select: { familyId: true } });
    if (stored) await revokeFamily(tx, stored.familyId);
  });
}

module.exports = { issueSession, rotateRefreshToken, revokeRefreshToken, storeRefreshToken, REUSE_GRACE_MS };
