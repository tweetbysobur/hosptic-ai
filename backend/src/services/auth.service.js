const { randomUUID } = require("crypto");
const { withTenant, withUser } = require("../db/tenant");
const { getPrisma } = require("../db/prisma");
const { hashPassword, verifyPassword, verifyDummy, randomToken } = require("../utils/security");
const { AppError, forbidden, unauthorized, conflict } = require("../utils/AppError");
const { ROLES } = require("../utils/permissions");
const { signAccessToken } = require("../utils/tokens");
const { issueSession, storeRefreshToken } = require("./session.service");
const { slugify } = require("../utils/slug");

const publicUser = (user) => ({ id: user.id, fullName: user.fullName, email: user.email });
// kind tells the client which experience to open: PROVIDER (organisation) or PERSONAL (Hosptic Public).
const publicOrganization = (org) => ({ id: org.id, name: org.name, slug: org.slug, kind: org.kind || "PROVIDER" });

/**
 * Names and roles for a user's active memberships. Organization rows are visible only inside their
 * own tenant context, so each name is read with that organisation set. Only organisations the user
 * already belongs to are read. The list is ordered as login picks its default: oldest membership first.
 */
async function membershipSummaries(userId, memberships) {
  const out = [];
  for (const m of memberships) {
    const org = await withTenant(
      m.organizationId,
      (tx) => tx.organization.findUnique({ where: { id: m.organizationId }, select: { id: true, name: true, slug: true, kind: true } }),
      userId
    );
    if (org) out.push({ ...publicOrganization(org), role: m.role });
  }
  return out;
}

async function activeMemberships(userId) {
  return withUser(userId, (tx) =>
    tx.membership.findMany({
      where: { userId, status: "ACTIVE" },
      orderBy: { createdAt: "asc" },
      select: { organizationId: true, role: true },
    })
  );
}

/**
 * Creates the user, their first workspace and its membership in one transaction. The workspace id
 * is generated here so the tenant context can be set before the insert, which the RLS policy requires.
 * - Provider: an organisation named by the person, who becomes its administrator.
 * - Personal (Hosptic Public): a private workspace with the person as its only member
 *   (PERSONAL_OWNER). It has no name to manage and nobody can be added to it.
 */
async function createAccount({ fullName, email, password, workspace }) {
  const passwordHash = await hashPassword(password);
  const userId = randomUUID();
  const organizationId = randomUUID();
  const suffix = randomToken(4).toLowerCase().replace(/[^a-z0-9]/g, "x");
  const slug = workspace.kind === "PERSONAL" ? `personal-${organizationId.slice(0, 8)}-${suffix}` : `${slugify(workspace.name)}-${suffix}`;

  let created;
  try {
    created = await withTenant(
      organizationId,
      async (tx) => {
        const user = await tx.user.create({ data: { id: userId, fullName, email, passwordHash } });
        const organization = await tx.organization.create({
          data: { id: organizationId, name: workspace.name, slug, email: workspace.email || null, kind: workspace.kind },
        });
        const membership = await tx.membership.create({ data: { organizationId, userId, role: workspace.role } });
        const refreshToken = await storeRefreshToken(tx, userId, organizationId);
        return { user, organization, membership, refreshToken };
      },
      userId
    );
  } catch (err) {
    if (err && err.code === "P2002") {
      throw conflict("An account with this email already exists");
    }
    throw err;
  }

  return {
    user: publicUser(created.user),
    organization: publicOrganization(created.organization),
    role: created.membership.role,
    memberships: [{ ...publicOrganization(created.organization), role: created.membership.role }],
    session: {
      accessToken: signAccessToken({ userId, organizationId }),
      refreshToken: created.refreshToken,
      csrfToken: randomToken(24),
    },
  };
}

/** Hosptic Provider: the person creates an organisation and becomes its administrator. */
function register({ fullName, email, password, organizationName, organizationEmail }) {
  return createAccount({ fullName, email, password, workspace: { kind: "PROVIDER", name: organizationName, email: organizationEmail, role: ROLES.ORGANIZATION_ADMIN } });
}

/** Hosptic Public: a personal account with its own private workspace. */
function registerPersonal({ fullName, email, password }) {
  return createAccount({ fullName, email, password, workspace: { kind: "PERSONAL", name: "Personal workspace", role: ROLES.PERSONAL_OWNER } });
}

async function login({ email, password, organizationId }) {
  const user = await getPrisma().user.findUnique({ where: { email } });
  if (!user) {
    await verifyDummy(password);
    throw unauthorized("Invalid email or password");
  }
  if (!(await verifyPassword(password, user.passwordHash))) {
    throw unauthorized("Invalid email or password");
  }

  const memberships = await activeMemberships(user.id);
  if (memberships.length === 0) {
    throw forbidden("This account has no active organisation membership");
  }

  const membership = organizationId
    ? memberships.find((m) => m.organizationId === organizationId)
    : memberships[0];
  if (!membership) {
    throw forbidden("You are not a member of the requested organisation");
  }

  const organization = await withTenant(membership.organizationId, (tx) =>
    tx.organization.findUnique({ where: { id: membership.organizationId } })
  );
  const summaries = await membershipSummaries(user.id, memberships);
  const session = await issueSession(user.id, membership.organizationId);
  return {
    user: publicUser(user),
    organization: publicOrganization(organization),
    role: membership.role,
    // Kept for existing clients: organisation ids, present only with more than one membership.
    organizations: memberships.length > 1 ? memberships.map((m) => m.organizationId) : undefined,
    memberships: summaries,
    session,
  };
}

async function me(auth) {
  const { user, organization } = await withTenant(
    auth.organizationId,
    async (tx) => ({
      user: await tx.user.findUnique({ where: { id: auth.userId } }),
      organization: await tx.organization.findUnique({ where: { id: auth.organizationId } }),
    }),
    auth.userId
  );
  if (!user || !organization) {
    throw new AppError(404, "Account not found", "NOT_FOUND");
  }
  const memberships = await membershipSummaries(auth.userId, await activeMemberships(auth.userId));
  return { user: publicUser(user), organization: publicOrganization(organization), role: auth.role, memberships };
}

module.exports = { register, registerPersonal, login, me };
