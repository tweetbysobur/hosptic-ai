// Session model. The authoritative check is GET /api/v1/auth/me. Role permissions mirror the
// role table in backend/README.md, and the backend enforces them again on every request.

import { ApiError } from "../api/errors.js";

export const ROLE_LABELS = {
  ORGANIZATION_ADMIN: "Administrator",
  RESEARCHER: "Researcher",
  ANALYST: "Analyst",
  VIEWER: "Viewer",
  PERSONAL_OWNER: "Personal account",
};

// PROVIDER: an organisation with members (Hosptic Provider). PERSONAL: one person's private
// workspace (Hosptic Public). The backend records this on the workspace; it is never inferred here.
export const isPersonal = (session) => session?.organization?.kind === "PERSONAL";

export function sessionFromMe(data) {
  if (!data?.user?.id || !data?.organization?.id || !ROLE_LABELS[data?.role]) return null;
  return {
    user: { id: data.user.id, fullName: data.user.fullName ?? "", email: data.user.email ?? "" },
    organization: { id: data.organization.id, name: data.organization.name ?? "", slug: data.organization.slug ?? "", kind: data.organization.kind === "PERSONAL" ? "PERSONAL" : "PROVIDER" },
    role: data.role,
    memberships: membershipsFrom(data),
  };
}

// Active memberships from POST /auth/login, /auth/register or GET /auth/me: { id, name, slug, role }.
// Entries without an id or a known role are dropped, so the picker can only offer real memberships.
export function membershipsFrom(data) {
  const list = Array.isArray(data?.memberships) ? data.memberships : [];
  const seen = new Set();
  return list
    .filter((m) => m && typeof m.id === "string" && ROLE_LABELS[m.role] && !seen.has(m.id) && seen.add(m.id))
    .map((m) => ({ id: m.id, name: String(m.name || "Organisation"), slug: m.slug || "", role: m.role, kind: m.kind === "PERSONAL" ? "PERSONAL" : "PROVIDER" }));
}

export function permissionsFor(role) {
  // The only member of a personal workspace: everything for their own data, no members or settings.
  if (role === "PERSONAL_OWNER") {
    return { viewAnalyses: true, uploadDatasets: true, previewRows: true, runAnalyses: true, generateReports: true, manageMembers: false, conversations: true };
  }
  return {
    viewAnalyses: ["ORGANIZATION_ADMIN", "RESEARCHER", "ANALYST", "VIEWER"].includes(role),
    uploadDatasets: ["ORGANIZATION_ADMIN", "RESEARCHER"].includes(role),
    previewRows: ["ORGANIZATION_ADMIN", "RESEARCHER", "ANALYST"].includes(role),
    runAnalyses: ["ORGANIZATION_ADMIN", "RESEARCHER", "ANALYST"].includes(role),
    generateReports: ["ORGANIZATION_ADMIN", "RESEARCHER"].includes(role),
    manageMembers: role === "ORGANIZATION_ADMIN",
    // Saved conversations: everyone who can run analyses. Viewers get 403 on create.
    conversations: ["ORGANIZATION_ADMIN", "RESEARCHER", "ANALYST"].includes(role),
  };
}

// Resolves the browser session. Returns one of:
//   { state: "authenticated", session }  the backend accepted the session (refreshing if needed)
//   { state: "expired" }                 no valid session; the user must sign in
//   { state: "unavailable", error }      the service is unreachable, unconfigured or failing
export async function loadSession(api) {
  try {
    const session = sessionFromMe(await api.auth.me());
    if (session) return { state: "authenticated", session };
    return { state: "unavailable", error: new ApiError({ code: "INVALID_RESPONSE" }) };
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return { state: "expired" };
    return { state: "unavailable", error };
  }
}

// Whether the signed-in member may delete this dataset, mirroring the backend rule in
// backend/src/services/dataset.service.js: administrators any dataset, researchers only datasets
// they uploaded (uploadedById), everyone else none. When ownership is unknown the answer is no.
// The backend checks again on every request.
export function canDeleteDataset(session, dataset) {
  if (!session || !dataset) return false;
  if (session.role === "ORGANIZATION_ADMIN") return true;
  if (session.role === "RESEARCHER" || session.role === "PERSONAL_OWNER") {
    const me = session.user?.id;
    return Boolean(me && dataset.uploadedById && dataset.uploadedById === me);
  }
  return false;
}

// Renaming a dataset follows the same rule as deleting it (backend datasets:update).
export const canRenameDataset = canDeleteDataset;

// Rename and delete of a report, mirroring backend reports:update and reports:delete:
// administrators any report, researchers the reports they generated, everyone else none.
export function canManageReport(session, report) {
  if (!session || !report) return false;
  if (session.role === "ORGANIZATION_ADMIN") return true;
  if (session.role === "RESEARCHER" || session.role === "PERSONAL_OWNER") {
    const me = session.user?.id;
    return Boolean(me && report.generatedById && report.generatedById === me);
  }
  return false;
}
