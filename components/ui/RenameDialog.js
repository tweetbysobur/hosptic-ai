"use client";

import { useEffect, useState } from "react";
import Modal from "./Modal";
import { validateName } from "@/lib/workspace/names";

// Rename dialog for datasets, reports and conversations. `onSave(name)` returns a promise and
// throws an Error whose message is shown under the field. The dialog closes only after the save
// succeeds, so a failed request never loses what was typed.
export default function RenameDialog({ open, title, label, initial = "", min = 1, max = 160, noun = "name", hint = null, onSave, onClose }) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) { setValue(initial); setError(null); setSaving(false); }
  }, [open, initial]);

  const trimmed = value.trim();
  const unchanged = trimmed === String(initial).trim();

  const submit = async (e) => {
    e.preventDefault();
    if (saving) return;
    const problem = validateName(value, { min, max, noun });
    if (problem) { setError(problem); return; }
    if (unchanged) { onClose(); return; }
    setSaving(true);
    setError(null);
    try {
      await onSave(trimmed);
      onClose();
    } catch (err) {
      setError(`${String(err?.message || "The change could not be saved").replace(/\.$/, "")}.`);
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} labelledBy="rename-title" busy={saving}>
      <form onSubmit={submit} noValidate>
        <h2 id="rename-title" className="modal-title">{title}</h2>
        {hint && <p className="modal-body">{hint}</p>}
        <label className="field-label" htmlFor="rename-input">{label}</label>
        <input
          id="rename-input"
          className="field-input"
          value={value}
          data-autofocus
          onChange={(e) => { setValue(e.target.value); setError(null); }}
          onFocus={(e) => e.currentTarget.select()}
          maxLength={max + 20}
          disabled={saving}
          aria-invalid={error ? "true" : undefined}
          aria-describedby={error ? "rename-error" : undefined}
        />
        {error && <p id="rename-error" className="field-error" role="alert">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className="btn primary" disabled={saving || !trimmed || unchanged}>{saving ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </Modal>
  );
}
