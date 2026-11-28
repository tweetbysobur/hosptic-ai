"use client";

import { useState } from "react";
import { Pencil, Trash2, Plus, MessagesSquare, RotateCcw } from "lucide-react";
import { relativeTime } from "@/lib/store";
import { useConfirm } from "./ui/ConfirmDialog";
import { plural } from "@/lib/format";

// One conversation row with inline rename and a confirmed delete.
function ConversationRow({ c, meta, deleteBody, onOpen, onRename, onDelete }) {
  const confirm = useConfirm();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const finish = () => { if (draft.trim() && draft.trim() !== c.title) onRename(c.id, draft.trim().slice(0, 120)); setEditing(false); };
  return (
    <div className="row">
      <MessagesSquare size={16} strokeWidth={1.75} color="var(--ink-3)" aria-hidden="true" />
      {editing ? (
        <input
          className="search" style={{ flex: 1, width: "auto" }} autoFocus value={draft} aria-label="Conversation title" maxLength={120}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={finish}
          onKeyDown={(e) => { if (e.key === "Enter") finish(); if (e.key === "Escape") setEditing(false); }}
        />
      ) : (
        <button className="row-main" onClick={() => onOpen(c.id)}>
          <div className="row-title">{c.title}</div>
          <div className="row-meta">{meta}</div>
        </button>
      )}
      <div className="row-actions">
        <button className="icon-btn" onClick={() => { setEditing(true); setDraft(c.title); }} aria-label={`Rename ${c.title}`} title="Rename"><Pencil size={15} strokeWidth={1.75} /></button>
        <button
          className="icon-btn"
          disabled={busy}
          onClick={async () => {
            if (!(await confirm({ title: "Delete this conversation?", body: `“${c.title}”: ${deleteBody}`, confirmLabel: "Delete conversation", tone: "danger" }))) return;
            setBusy(true);
            await onDelete(c.id);
            setBusy(false);
          }}
          aria-label={`Delete ${c.title}`}
          title="Delete"
        >
          <Trash2 size={15} strokeWidth={1.75} />
        </button>
      </div>
    </div>
  );
}

export function ConversationsPage({ conversations, deviceConversations = [], status = "ready", onRetry, datasetName = () => "", onOpen, onRename, onDelete, onNew }) {
  const [q, setQ] = useState("");
  const match = (c) => [c.title, c.lastQuestion, c.dataset?.name].some((v) => String(v || "").toLowerCase().includes(q.trim().toLowerCase()));
  const list = conversations.filter(match);
  const device = deviceConversations.filter(match);
  const accountMeta = (c) => {
    const name = c.dataset?.name || datasetName(c.datasetId);
    const parts = [name, c.turnCount !== null ? plural(c.turnCount, "question", "questions") : null, relativeTime(c.updatedAt)].filter(Boolean);
    return (
      <>
        {parts.join(" · ")}
        {c.dataset?.available === false && <> · <span className="cv-gone">Dataset deleted</span></>}
      </>
    );
  };
  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-head">
          <div>
            <h1>Conversations</h1>
            <p>Your analyses, saved to your account with their questions and answers. Only you can see them.</p>
          </div>
          <div className="spacer" />
          <input className="search" placeholder="Search conversations" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search conversations" />
          <button className="btn primary" onClick={onNew}><Plus size={14} /> New analysis</button>
        </div>

        {status === "loading" && (
          <ul className="ds-list sk-list" aria-label="Loading conversations">
            {[0, 1, 2].map((i) => <li key={i} className="ds-row"><div className="sk sk-row" /></li>)}
          </ul>
        )}
        {status === "error" && (
          <div className="notice" role="alert">
            <div className="notice-body">
              <div className="notice-title">Your conversations could not be loaded</div>
              <div className="notice-text">Check your connection, then try again.</div>
            </div>
            <button type="button" className="btn" onClick={onRetry}><RotateCcw size={14} /> Try again</button>
          </div>
        )}
        {status === "ready" && (
          <div className="list">
            {list.length === 0 && (
              <div className="empty-list">{conversations.length ? "No conversations match your search." : "No conversations yet. Start a new analysis to create one."}</div>
            )}
            {list.map((c) => (
              <ConversationRow
                key={c.id}
                c={c}
                meta={accountMeta(c)}
                deleteBody="its questions and answers are removed from your conversations. Reports made from it stay in Reports. This cannot be undone."
                onOpen={onOpen}
                onRename={onRename}
                onDelete={onDelete}
              />
            ))}
          </div>
        )}

        {deviceConversations.length > 0 && (
          <section className="cv-section" aria-labelledby="cv-device">
            <h2 id="cv-device">Saved in this browser</h2>
            <p>These conversations were saved on this device before conversations moved to your account. Moving them would run every analysis again, so they stay here to read. New questions start a saved conversation.</p>
            <div className="list">
              {device.length === 0 && <div className="empty-list">No conversations in this browser match your search.</div>}
              {device.map((c) => (
                <ConversationRow
                  key={c.id}
                  c={c}
                  meta={[plural(c.turnCount, "analysis", "analyses"), relativeTime(c.updatedAt)].join(" · ")}
                  deleteBody="its analyses are removed from this browser. This cannot be undone."
                  onOpen={onOpen}
                  onRename={onRename}
                  onDelete={onDelete}
                />
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
