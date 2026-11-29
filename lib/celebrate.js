// A one-time flag that survives the navigation from a sign-in or sign-up page to the workspace.
// The workspace reads it once, plays the celebration and clears it.
const KEY = "hosptic.celebrate";

export function markCelebration(kind) {
  try { window.sessionStorage.setItem(KEY, kind); } catch {}
}

export function takeCelebration() {
  try {
    const kind = window.sessionStorage.getItem(KEY);
    window.sessionStorage.removeItem(KEY);
    return kind === "signup" || kind === "signin" ? kind : null;
  } catch {
    return null;
  }
}
