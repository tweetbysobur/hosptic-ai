// Stage 11: conversations saved in this browser are shown only to the member and organisation
// they belong to, and are never deleted by that check.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { deviceOwnerAllows, loadConversations } from "../../lib/store.js";
import { clearLocalWorkspaceData } from "../../lib/auth/local-data.js";

beforeEach(() => {
  const data = new Map();
  globalThis.window = { localStorage: { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) } };
});

test("the first member to open the workspace owns the browser's conversations", () => {
  window.localStorage.setItem("hosptic.live.conversations.v2", JSON.stringify([{ id: "c1", title: "Old" }]));
  assert.equal(deviceOwnerAllows("u1:o1"), true);
  assert.equal(deviceOwnerAllows("u1:o1"), true);
});

test("another member, or the same member in another organisation, does not see them, and they are kept", () => {
  window.localStorage.setItem("hosptic.live.conversations.v2", JSON.stringify([{ id: "c1", title: "Old" }]));
  deviceOwnerAllows("u1:o1");
  assert.equal(deviceOwnerAllows("u2:o1"), false);
  assert.equal(deviceOwnerAllows("u1:o2"), false);
  assert.equal(loadConversations("hosptic.live.conversations.v2").length, 1, "nothing is deleted");
});

test("no session, no conversations", () => {
  assert.equal(deviceOwnerAllows(null), false);
});

test("signing out clears the conversations and their owner together", () => {
  window.localStorage.setItem("hosptic.live.conversations.v2", "[]");
  deviceOwnerAllows("u1:o1");
  clearLocalWorkspaceData();
  assert.equal(window.localStorage.getItem("hosptic.live.conversations.owner"), null);
  assert.equal(window.localStorage.getItem("hosptic.live.conversations.v2"), null);
});
