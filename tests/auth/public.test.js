// Hosptic Public on the frontend: account type from the backend, personal permissions, the
// personal registration request and its validation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sessionFromMe, membershipsFrom, permissionsFor, isPersonal, canDeleteDataset, canManageReport, ROLE_LABELS } from "../../lib/auth/session.js";
import { validatePersonalRegistration, hasErrors } from "../../lib/auth/validation.js";
import { createApiClient } from "../../lib/api/client.js";

const me = (kind, role) => ({ user: { id: "u1", fullName: "Pat", email: "p@x.org" }, organization: { id: "w1", name: "Personal workspace", slug: "personal-1", kind }, role, memberships: [{ id: "w1", name: "Personal workspace", role, kind }] });

test("the account type comes from the backend's workspace kind", () => {
  assert.equal(isPersonal(sessionFromMe(me("PERSONAL", "PERSONAL_OWNER"))), true);
  assert.equal(isPersonal(sessionFromMe(me("PROVIDER", "ANALYST"))), false);
  assert.equal(sessionFromMe({ ...me(undefined, "VIEWER") }).organization.kind, "PROVIDER", "older responses read as Provider");
  assert.equal(membershipsFrom(me("PERSONAL", "PERSONAL_OWNER"))[0].kind, "PERSONAL");
  assert.equal(ROLE_LABELS.PERSONAL_OWNER, "Personal account");
});

test("a personal owner can do everything with their own data and nothing with members", () => {
  const p = permissionsFor("PERSONAL_OWNER");
  assert.deepEqual(p, { viewAnalyses: true, uploadDatasets: true, previewRows: true, runAnalyses: true, generateReports: true, manageMembers: false, conversations: true });
  const s = { role: "PERSONAL_OWNER", user: { id: "u1" } };
  assert.equal(canDeleteDataset(s, { uploadedById: "u1" }), true);
  assert.equal(canDeleteDataset(s, { uploadedById: "u2" }), false);
  assert.equal(canManageReport(s, { generatedById: "u1" }), true);
  assert.equal(canManageReport(s, { generatedById: "u2" }), false);
});

test("Provider roles keep their permissions", () => {
  assert.equal(permissionsFor("ORGANIZATION_ADMIN").manageMembers, true);
  assert.equal(permissionsFor("VIEWER").runAnalyses, false);
  assert.equal(permissionsFor("ANALYST").uploadDatasets, false);
});

test("personal registration checks the same account fields and asks for no organisation", () => {
  const ok = validatePersonalRegistration({ fullName: "Pat Person", email: "pat@example.org", password: "Strong-pass-123", confirmPassword: "Strong-pass-123" });
  assert.equal(hasErrors(ok), false);
  assert.equal("organizationName" in ok, false);
  const bad = validatePersonalRegistration({ fullName: "P", email: "nope", password: "short", confirmPassword: "other" });
  assert.equal(hasErrors(bad), true);
  for (const k of ["fullName", "email", "password", "confirmPassword"]) assert.ok(bad[k], k);
});

test("the personal registration request sends only the account fields", async () => {
  const calls = [];
  const client = createApiClient({ fetchImpl: async (url, init) => { calls.push({ url, body: JSON.parse(init.body) }); return new Response(JSON.stringify({ success: true, data: {} }), { status: 201 }); }, readCookie: () => null });
  await client.auth.registerPersonal({ fullName: "Pat", email: "p@x.org", password: "Strong-pass-123", organizationName: "ignored" });
  assert.equal(calls[0].url, "/api/v1/auth/register/personal");
  assert.deepEqual(calls[0].body, { fullName: "Pat", email: "p@x.org", password: "Strong-pass-123" });
});

test("a failed personal registration is not answered with a session refresh", async () => {
  const calls = [];
  const client = createApiClient({ fetchImpl: async (url) => { calls.push(url); return new Response(JSON.stringify({ success: false, error: { code: "UNAUTHORIZED", message: "x" } }), { status: 401 }); }, readCookie: () => null });
  await assert.rejects(client.auth.registerPersonal({ fullName: "Pat", email: "p@x.org", password: "Strong-pass-123" }));
  assert.deepEqual(calls, ["/api/v1/auth/register/personal"]);
});
