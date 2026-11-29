const ROLES = Object.freeze({
  ORGANIZATION_ADMIN: "ORGANIZATION_ADMIN",
  RESEARCHER: "RESEARCHER",
  ANALYST: "ANALYST",
  VIEWER: "VIEWER",
  // Sole member of a personal (Hosptic Public) workspace. Everything for their own data, nothing
  // about members or organisation settings, which a personal workspace does not have.
  PERSONAL_OWNER: "PERSONAL_OWNER",
});

const PERMISSIONS = Object.freeze({
  "org:read": [ROLES.ORGANIZATION_ADMIN, ROLES.RESEARCHER, ROLES.ANALYST, ROLES.VIEWER, ROLES.PERSONAL_OWNER],
  "org:update": [ROLES.ORGANIZATION_ADMIN],
  "members:read": [ROLES.ORGANIZATION_ADMIN],
  "members:manage": [ROLES.ORGANIZATION_ADMIN],
  "datasets:read": [ROLES.ORGANIZATION_ADMIN, ROLES.RESEARCHER, ROLES.ANALYST, ROLES.VIEWER, ROLES.PERSONAL_OWNER],
  "datasets:upload": [ROLES.ORGANIZATION_ADMIN, ROLES.RESEARCHER, ROLES.PERSONAL_OWNER],
  "datasets:preview": [ROLES.ORGANIZATION_ADMIN, ROLES.RESEARCHER, ROLES.ANALYST, ROLES.PERSONAL_OWNER],
  "datasets:download": [ROLES.ORGANIZATION_ADMIN, ROLES.RESEARCHER, ROLES.ANALYST, ROLES.PERSONAL_OWNER],
  "datasets:delete": [ROLES.ORGANIZATION_ADMIN, ROLES.RESEARCHER, ROLES.PERSONAL_OWNER],
  // Researchers may rename only datasets they uploaded. The service checks ownership.
  "datasets:update": [ROLES.ORGANIZATION_ADMIN, ROLES.RESEARCHER, ROLES.PERSONAL_OWNER],
  "analysis:read": [ROLES.ORGANIZATION_ADMIN, ROLES.RESEARCHER, ROLES.ANALYST, ROLES.VIEWER, ROLES.PERSONAL_OWNER],
  "analysis:create": [ROLES.ORGANIZATION_ADMIN, ROLES.RESEARCHER, ROLES.ANALYST, ROLES.PERSONAL_OWNER],
  "reports:read": [ROLES.ORGANIZATION_ADMIN, ROLES.RESEARCHER, ROLES.ANALYST, ROLES.VIEWER, ROLES.PERSONAL_OWNER],
  "reports:create": [ROLES.ORGANIZATION_ADMIN, ROLES.RESEARCHER, ROLES.PERSONAL_OWNER],
  // Researchers may rename or delete only reports they generated. The service checks ownership.
  "reports:update": [ROLES.ORGANIZATION_ADMIN, ROLES.RESEARCHER, ROLES.PERSONAL_OWNER],
  "reports:delete": [ROLES.ORGANIZATION_ADMIN, ROLES.RESEARCHER, ROLES.PERSONAL_OWNER],
  // Conversations are private to their creator. Viewers cannot run analyses, so they cannot start one.
  "conversations:read": [ROLES.ORGANIZATION_ADMIN, ROLES.RESEARCHER, ROLES.ANALYST, ROLES.VIEWER, ROLES.PERSONAL_OWNER],
  "conversations:create": [ROLES.ORGANIZATION_ADMIN, ROLES.RESEARCHER, ROLES.ANALYST, ROLES.PERSONAL_OWNER],
});

function can(role, permission) {
  const allowed = PERMISSIONS[permission];
  if (!allowed) {
    throw new Error(`Unknown permission: ${permission}`);
  }
  return allowed.includes(role);
}

module.exports = { ROLES, PERMISSIONS, can };
