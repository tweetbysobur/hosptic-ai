/**
 * Analysis privacy (Stage 11.2). The analyses a member may read: organisation-wide ones and their
 * own private ones. Administrators follow the same rule. Every analysis read uses this, so another
 * member's private analysis answers 404, exactly like one that does not exist. Row-Level Security
 * enforces the same rule in the database (migration 20261202090000_analysis_visibility).
 */
const visibleTo = (auth) => ({
  organizationId: auth.organizationId,
  OR: [{ visibility: "ORGANIZATION" }, { userId: auth.userId }],
});

module.exports = { visibleTo };
