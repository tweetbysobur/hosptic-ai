// Name checks for rename dialogs, matching the backend validators: trimmed, within the length
// limits, and free of line breaks or other control characters.

const CONTROL = /[\u0000-\u001f\u007f]/;

/** Returns an error message for a new name, or null when it is acceptable. */
export function validateName(value, { min = 1, max = 160, noun = "name" } = {}) {
  const v = String(value ?? "").trim();
  if (!v) return `Enter a ${noun}.`;
  if (v.length < min) return `Use at least ${min} characters.`;
  if (v.length > max) return `Use ${max} characters or fewer.`;
  if (CONTROL.test(v)) return "Remove line breaks and other hidden characters.";
  return null;
}
