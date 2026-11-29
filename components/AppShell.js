"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Menu } from "lucide-react";
import Sidebar from "./Sidebar";
import Workspace from "./Workspace";
import { ConversationsPage } from "./Pages";
import { ReportsLibrary, ReportDetail } from "./live/ReportsLibrary";
import { loadConversations, saveConversations, uid, titleFrom, downloadBlob, deviceOwnerAllows } from "@/lib/store";
import { liveAdapter } from "@/lib/workspace/live-adapter";
import { conversationMessages } from "@/lib/workspace/live-mapping";
import { useSession } from "./auth/SessionProvider";
import { ROLE_LABELS, permissionsFor, canDeleteDataset, canRenameDataset, canManageReport, isPersonal } from "@/lib/auth/session";
import LiveHome from "./live/LiveHome";
import Home from "./live/Home";
import UploadDialog from "./live/UploadDialog";
import DatasetDetail from "./live/DatasetDetail";
import Settings from "./settings/Settings";
import RenameDialog from "./ui/RenameDialog";
import { ConfirmProvider, useConfirm } from "./ui/ConfirmDialog";

export default function AppShell(props) {
  return (
    <ConfirmProvider>
      <WorkspaceShell {...props} />
    </ConfirmProvider>
  );
}

const fileBase = (title) => String(title || "report").slice(0, 50).replace(/[^\w]+/g, "-").toLowerCase();
const now = () => new Date().toISOString();

// Conversations saved in this browser by earlier builds. They cannot be moved to the account
// (that would run every analysis again), so they stay readable here until the member deletes them.
const deviceEntry = (c) => ({
  id: c.id,
  source: "device",
  title: c.title || "Untitled",
  datasetId: Array.isArray(c.datasetIds) ? c.datasetIds[0] || null : null,
  dataset: null,
  createdAt: c.createdAt,
  updatedAt: c.updatedAt || c.createdAt,
  turnCount: Array.isArray(c.messages) ? c.messages.filter((m) => m.role === "assistant").length : 0,
});

function WorkspaceShell({ adapter = liveAdapter }) {
  const confirm = useConfirm();
  const session = useSession();
  const permissions = permissionsFor(session?.role);
  // Hosptic Public: one person's private workspace. Same pages, personal wording, no organisation tools.
  const personal = isPersonal(session);

  const [ready, setReady] = useState(false);
  // Roles that cannot run analyses (viewers) start on Datasets and never see analysis controls.
  const [view, setView] = useState("home");
  const [settingsSection, setSettingsSection] = useState("organisation");
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);

  // Account conversations (summaries) and the turns of each one opened in this visit.
  const [conversations, setConversations] = useState([]);
  const [conversationsStatus, setConversationsStatus] = useState(permissions.conversations ? "loading" : "ready");
  const [threads, setThreads] = useState({});
  // Read-only conversations from this browser's storage.
  const [deviceConversations, setDeviceConversations] = useState([]);

  const [reports, setReports] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [openReportId, setOpenReportId] = useState(null);
  const [openDatasetId, setOpenDatasetId] = useState(null);
  const [openDatasetTab, setOpenDatasetTab] = useState("columns");
  const [datasets, setDatasets] = useState([]);
  const [datasetsStatus, setDatasetsStatus] = useState("loading");
  const [draftDatasets, setDraftDatasets] = useState([]);
  const [pending, setPending] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [status, setStatus] = useState(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [rename, setRename] = useState(null);
  // Stays the same while a new conversation is being saved, so the workspace is not remounted.
  const [workspaceKey, setWorkspaceKey] = useState("new");
  const inFlight = useRef(false);

  // The organisation name can change in Settings; the session keeps the name from sign-in.
  const [orgName, setOrgName] = useState(null);
  const identity = session
    ? personal
      ? { name: "Personal workspace", meta: "Hosptic Public", user: session.user.fullName, email: session.user.email }
      : { name: orgName || session.organization.name, meta: ROLE_LABELS[session.role] || "Member", user: session.user.fullName, email: session.user.email }
    : adapter.identity;
  const storageKeys = adapter.storage;

  // Only ready datasets with column details can be analysed.
  const analysable = useMemo(() => datasets.filter((d) => Array.isArray(d.variables)), [datasets]);

  // Short confirmation after a save, announced to screen readers and cleared after a few seconds.
  const announce = useCallback((text) => setStatus({ text, at: Date.now() }), []);
  useEffect(() => {
    if (!status) return;
    const t = setTimeout(() => setStatus(null), 4000);
    return () => clearTimeout(t);
  }, [status]);

  useEffect(() => {
    // Shown only to the member and organisation they belong to (see deviceOwnerAllows).
    const owner = session ? `${session.user.id}:${session.organization.id}` : null;
    setDeviceConversations(deviceOwnerAllows(owner) ? loadConversations(storageKeys.conversations) : []);
    try { setCollapsed(window.localStorage.getItem("hosptic.sidebar") === "collapsed"); } catch {}
    adapter.purgeLegacy?.();
    setReady(true);
  }, [adapter, storageKeys, session?.user?.id, session?.organization?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Only member actions (rename, delete) change device conversations, and each change is saved.
  const updateDevice = (fn) => setDeviceConversations((cs) => {
    const next = fn(cs);
    saveConversations(next, storageKeys.conversations);
    return next;
  });

  const loadDatasets = useCallback(() => {
    // A refresh keeps the current view, so an open upload dialog is not unmounted mid-flow.
    setDatasetsStatus((s) => (s === "loading" ? "loading" : "refreshing"));
    return adapter.listDatasets()
      .then((items) => { setDatasets(items); setDatasetsStatus("ready"); return items; })
      .catch(() => { setDatasets([]); setDatasetsStatus("error"); return []; });
  }, [adapter]);

  const [reportsStatus, setReportsStatus] = useState("loading");
  const loadReports = useCallback(() => adapter.listReports()
    .then((items) => { setReports(items); setReportsStatus("ready"); })
    .catch(() => setReportsStatus((s) => (s === "ready" ? "ready" : "error"))), [adapter]);

  // The newest analyses in the organisation and the total, for Home.
  const [analyses, setAnalyses] = useState({ status: "loading", items: [], total: 0 });
  const loadAnalyses = useCallback(() => adapter.recentAnalyses(5)
    .then((r) => setAnalyses({ status: "ready", ...r }))
    .catch(() => setAnalyses((a) => (a.status === "ready" ? a : { status: "error", items: [], total: 0 }))), [adapter]);

  const loadConversationList = useCallback(() => {
    if (!permissions.conversations) return Promise.resolve();
    setConversationsStatus((s) => (s === "ready" ? "ready" : "loading"));
    return adapter.listConversations()
      .then((items) => {
        // Conversations created in this visit keep their place and title: a list read while the
        // first question is still running has no title or turns for them yet.
        setConversations((current) => {
          const listed = new Set(items.map((c) => c.id));
          const local = Object.fromEntries(current.map((c) => [c.id, c]));
          const merged = items.map((c) => (local[c.id] && !c.lastQuestion ? { ...c, title: local[c.id].title, turnCount: Math.max(c.turnCount || 0, local[c.id].turnCount || 0) } : c));
          return [...current.filter((c) => (c.saving || c.fresh) && !listed.has(c.id)), ...merged];
        });
        setConversationsStatus("ready");
      })
      .catch(() => setConversationsStatus((s) => (s === "ready" ? "ready" : "error")));
  }, [adapter, permissions.conversations]);

  useEffect(() => { loadDatasets(); loadReports(); loadConversationList(); loadAnalyses(); }, [loadDatasets, loadReports, loadConversationList, loadAnalyses]);

  // Start new analyses on the first dataset that can be analysed.
  useEffect(() => {
    if (!activeId && draftDatasets.length === 0 && analysable[0]) setDraftDatasets([analysable[0].id]);
  }, [activeId, draftDatasets.length, analysable]);

  const datasetById = useCallback((id) => datasets.find((d) => d.id === id) || null, [datasets]);

  // Loads the turns of an account conversation the first time it is opened.
  const loadThread = useCallback(async (id) => {
    setThreads((t) => ({ ...t, [id]: { ...(t[id] || {}), status: "loading", messages: t[id]?.messages || [] } }));
    try {
      const detail = await adapter.getConversation(id);
      const ds = datasetById(detail.datasetId);
      setThreads((t) => ({ ...t, [id]: { status: "ready", messages: conversationMessages(detail, ds ? { id: ds.id, name: ds.name } : null) } }));
    } catch (e) {
      if (e.kind === "missing") {
        setConversations((cs) => cs.filter((c) => c.id !== id));
        setActiveId((a) => (a === id ? null : a));
        setNotice("This conversation is no longer available. It may have been deleted on another device");
      }
      setThreads((t) => ({ ...t, [id]: { status: "error", error: e.message, messages: t[id]?.messages || [] } }));
    }
  }, [adapter, datasetById]);

  const activeEntry = useMemo(() => {
    const own = conversations.find((c) => c.id === activeId);
    if (own) return own;
    const local = deviceConversations.find((c) => c.id === activeId);
    return local ? deviceEntry(local) : null;
  }, [conversations, deviceConversations, activeId]);

  // The open conversation in the shape the workspace renders.
  const active = useMemo(() => {
    if (!activeEntry) return null;
    if (activeEntry.source === "device") {
      const raw = deviceConversations.find((c) => c.id === activeEntry.id);
      return { ...deviceEntry(raw), messages: raw?.messages || [], datasetIds: raw?.datasetIds || [], threadStatus: "ready" };
    }
    const thread = threads[activeEntry.id];
    return {
      ...activeEntry,
      datasetIds: activeEntry.datasetId ? [activeEntry.datasetId] : [],
      messages: thread?.messages || [],
      threadStatus: activeEntry.saving ? "ready" : thread?.status || "loading",
      threadError: thread?.error || null,
    };
  }, [activeEntry, deviceConversations, threads]);

  useEffect(() => {
    if (activeEntry && activeEntry.source === "account" && !activeEntry.saving && !threads[activeEntry.id]) loadThread(activeEntry.id);
  }, [activeEntry, threads, loadThread]);

  const toggleCollapse = () => {
    setCollapsed((c) => {
      try { window.localStorage.setItem("hosptic.sidebar", c ? "expanded" : "collapsed"); } catch {}
      return !c;
    });
  };

  const navigate = (v) => { if (v === "settings") setSettingsSection("organisation"); setView(v); setDrawer(false); };

  const newAnalysis = useCallback((datasetId) => {
    if (!permissions.runAnalyses) return;
    setActiveId(null);
    setWorkspaceKey(`new-${uid()}`);
    setDraftDatasets(typeof datasetId === "string" ? [datasetId] : analysable[0] ? [analysable[0].id] : []);
    setView("chat");
    setDrawer(false);
    setError(null);
  }, [analysable, permissions.runAnalyses]);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); newAnalysis(); }
      if (e.key === "Escape") setDrawer(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [newAnalysis]);

  const openConversation = (id) => { setActiveId(id); setWorkspaceKey(id); setView("chat"); setDrawer(false); setError(null); };
  const isDevice = (id) => deviceConversations.some((c) => c.id === id) && !conversations.some((c) => c.id === id);

  const patchConversation = (id, fields) => setConversations((cs) => cs.map((c) => (c.id === id ? { ...c, ...fields } : c)));
  const appendMessages = (id, ...messages) => setThreads((t) => ({ ...t, [id]: { status: "ready", ...(t[id] || {}), messages: [...(t[id]?.messages || []), ...messages] } }));
  const toTop = (id) => setConversations((cs) => [cs.find((c) => c.id === id), ...cs.filter((c) => c.id !== id)].filter(Boolean));

  const renameConversation = async (id, title) => {
    const t = String(title || "").trim();
    if (!t) return;
    if (isDevice(id)) {
      updateDevice((cs) => cs.map((c) => (c.id === id ? { ...c, title: t } : c)));
      return;
    }
    const before = conversations.find((c) => c.id === id);
    if (!before || before.title === t) return;
    patchConversation(id, { title: t });
    try {
      const saved = await adapter.renameConversation(id, t.slice(0, 120));
      patchConversation(id, { title: saved.title, updatedAt: saved.updatedAt });
    } catch (e) {
      patchConversation(id, { title: before.title });
      setNotice(`The conversation could not be renamed. ${e.message || ""}`.trim());
    }
  };

  // Resolves to true once the conversation is gone, so the caller can close what it showed.
  const deleteConversation = async (id) => {
    if (isDevice(id)) {
      updateDevice((cs) => cs.filter((c) => c.id !== id));
    } else {
      try {
        await adapter.deleteConversation(id);
      } catch (e) {
        if (e.kind !== "missing") { setNotice(`The conversation could not be deleted. ${e.message || ""}`.trim()); return false; }
      }
      setConversations((cs) => cs.filter((c) => c.id !== id));
      setThreads((t) => { const n = { ...t }; delete n[id]; return n; });
      announce("Conversation deleted");
    }
    if (id === activeId) { setActiveId(null); setWorkspaceKey(`new-${uid()}`); }
    return true;
  };

  // A conversation is about one dataset. Choosing another dataset starts a new conversation, so
  // unrelated questions never share context.
  const setConversationDatasets = (ids) => {
    if (!active) { setDraftDatasets(ids); return; }
    const next = ids[0];
    if (next && next !== active.datasetIds[0]) newAnalysis(next);
  };

  const ask = async (text) => {
    const message = text.trim();
    if (!message || inFlight.current) return;
    setError(null);
    const fromDevice = active?.source === "device";
    const onAccount = active && active.source === "account" && !active.saving ? active : null;
    const datasetId = onAccount ? onAccount.datasetId : (fromDevice ? active.datasetIds[0] : draftDatasets[0]);
    if (!datasetId) return;
    // A report needs an analysis in this conversation first. Say so without creating anything.
    if (!onAccount && adapter.isReportRequest?.(message)) {
      setError({ conversationId: active?.id || null, message: "Run an analysis in this conversation first, then ask for a report of it", kind: "invalid", retry: null });
      return;
    }
    inFlight.current = true;

    // New conversation: show the question at once under a temporary id, then swap in the saved id.
    let id = onAccount ? onAccount.id : active?.saving ? active.id : `new-${uid()}`;
    if (!onAccount && !active?.saving) {
      const ds = datasetById(datasetId);
      setConversations((cs) => [{ id, source: "account", saving: true, title: titleFrom(message), datasetId, dataset: ds ? { id: ds.id, name: ds.name, available: true } : null, createdAt: now(), updatedAt: now(), turnCount: 0 }, ...cs]);
      setThreads((t) => ({ ...t, [id]: { status: "ready", messages: [] } }));
      setActiveId(id);
    }
    const history = (threads[id]?.messages || []).filter((m) => m.role === "assistant" && m.response).map((m) => m.response);
    appendMessages(id, { id: uid(), role: "user", text: message, at: now() });
    toTop(id);
    setPending({ conversationId: id, datasetIds: [datasetId] });

    try {
      if (!onAccount) {
        const created = await adapter.createConversation(datasetId);
        const tempId = id;
        id = created.id;
        setConversations((cs) => cs.map((c) => (c.id === tempId ? { ...created, title: c.title, fresh: true } : c)));
        setThreads((t) => { const n = { ...t, [id]: t[tempId] }; delete n[tempId]; return n; });
        setActiveId((a) => (a === tempId ? id : a));
        setPending({ conversationId: id, datasetIds: [datasetId] });
      }
      const response = await adapter.analyze({ message, datasetIds: [datasetId], history, datasets: analysable, conversationId: id });
      if (response.type === "report") loadReports();
      appendMessages(id, { id: response.analysisId || uid(), role: "assistant", response, at: now() });
      if (response.turnContext) {
        // The question's own context label, from the saved turn.
        setThreads((t) => {
          const msgs = [...(t[id]?.messages || [])];
          for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i].role === "user") { msgs[i] = { ...msgs[i], context: response.turnContext }; break; }
          return { ...t, [id]: { ...t[id], messages: msgs } };
        });
      }
      if (response.type === "analysis") loadAnalyses();
      if (response.type === "analysis") setConversations((cs) => cs.map((c) => (c.id === id ? { ...c, updatedAt: now(), turnCount: (c.turnCount || 0) + 1, lastQuestion: message } : c)));
    } catch (e) {
      setError({ conversationId: id, message: e.message || "Something went wrong", kind: e.kind || "failed", retry: message });
      if (e.kind === "missing" && onAccount) setNotice("This conversation is no longer available. Start a new analysis to continue");
    } finally {
      setPending(null);
      inFlight.current = false;
    }
  };

  const retry = () => {
    if (!error?.retry) return;
    const { conversationId, retry: text } = error;
    setThreads((t) => (t[conversationId] ? { ...t, [conversationId]: { ...t[conversationId], messages: t[conversationId].messages.slice(0, -1) } } : t));
    setTimeout(() => ask(text), 0);
  };

  // Creates the PDF report for one analysis and adds it to that conversation. Errors go back to the
  // caller, so the button can say what went wrong next to the analysis it belongs to.
  const createReport = async (conversationId, analysis) => {
    const response = await adapter.createReport(analysis);
    loadReports();
    if (!isDevice(conversationId)) appendMessages(conversationId, { id: uid(), role: "assistant", response, at: now() });
    return response.report;
  };

  const saveReportFile = async (report) => {
    const { blob, fileName } = await adapter.downloadReport(report);
    downloadBlob(fileName || report.fileName || `${fileBase(report.title)}.pdf`, blob);
  };
  const downloadReport = async (report) => {
    try {
      await saveReportFile(report);
    } catch (e) {
      setNotice(`The report could not be downloaded. ${e.message || ""}`.trim());
    }
  };
  // Opens the conversation an analysis belongs to, when it is one of the member's own.
  const findConversation = useCallback((analysisId, conversationId) => {
    const own = conversationId ? conversations.find((c) => c.id === conversationId && !c.saving) : null;
    if (own) return { id: own.id, title: own.title, open: () => openConversation(own.id) };
    if (!analysisId) return null;
    const c = deviceConversations.find((cv) => cv.messages?.some((m) => m.response?.analysisId === analysisId));
    return c ? { id: c.id, title: c.title, open: () => openConversation(c.id) } : null;
  }, [conversations, deviceConversations]); // eslint-disable-line react-hooks/exhaustive-deps

  // Opens the report page, which shows the PDF in place.
  const openReport = (report) => { setOpenReportId(report.id); setView("report"); setDrawer(false); };
  // Current names come from the dataset list. A report also carries its dataset's name, so a
  // dataset outside the list (still there but not loaded) keeps its name.
  const datasetName = useCallback((id) => {
    if (!id) return "";
    const d = datasets.find((x) => x.id === id);
    if (d) return d.name;
    const r = reports.find((x) => x.datasetId === id && x.datasetName && x.datasetAvailable !== false);
    return r ? r.datasetName : "Deleted dataset";
  }, [datasets, reports]);

  const deleteDataset = async (dataset) => {
    const ok = await confirm({
      title: `Delete ${dataset.name}?`,
      body: personal ? "The file is removed from your workspace. Analyses and reports made from it stay readable." : "The file is removed for everyone in your organisation. Analyses and reports made from it stay readable.",
      confirmLabel: "Delete dataset",
      tone: "danger",
    });
    if (!ok) return;
    try {
      await adapter.deleteDataset(dataset.id);
      setDraftDatasets((ids) => ids.filter((x) => x !== dataset.id));
      if (openDatasetId === dataset.id) { setOpenDatasetId(null); setView("datasets"); }
      await loadDatasets();
      setConversations((cs) => cs.map((c) => (c.datasetId === dataset.id && c.dataset ? { ...c, dataset: { ...c.dataset, available: false } } : c)));
    } catch (e) {
      setNotice(e.message || "The dataset could not be deleted");
    }
  };

  // Rename dialogs. Each save updates every place the name shows once the backend confirms it.
  const renameDataset = (dataset) => setRename({
    title: "Rename dataset",
    label: "Dataset name",
    initial: dataset.name,
    max: 160,
    hint: "Only the name changes. The uploaded file and its contents stay as they are.",
    save: async (name) => {
      const updated = await adapter.renameDataset(dataset.id, name);
      setDatasets((ds) => ds.map((d) => (d.id === dataset.id ? { ...d, ...updated } : d)));
      setConversations((cs) => cs.map((c) => (c.datasetId === dataset.id && c.dataset ? { ...c, dataset: { ...c.dataset, name: updated.name } } : c)));
      setReports((rs) => rs.map((r) => (r.datasetId === dataset.id ? { ...r, datasetName: updated.name } : r)));
      announce("Dataset renamed");
      return updated;
    },
  });

  const renameReport = (report) => setRename({
    title: "Rename report",
    label: "Report title",
    initial: report.title,
    min: 3,
    max: 160,
    noun: "title",
    hint: "The PDF is updated with the new title. Its date and author stay the same.",
    save: async (title) => {
      const updated = await adapter.renameReport(report.id, title);
      setReports((rs) => rs.map((r) => (r.id === report.id ? { ...r, ...Object.fromEntries(Object.entries(updated).filter(([, v]) => v !== null)) } : r)));
      announce("Report renamed");
      return updated;
    },
  });

  const deleteReport = async (report) => {
    const ok = await confirm({
      title: "Delete this report?",
      body: `“${report.title}” and its PDF are removed${personal ? "" : " for everyone in your organisation"}. The analysis it was made from is kept. This cannot be undone.`,
      confirmLabel: "Delete report",
      tone: "danger",
    });
    if (!ok) return false;
    try {
      await adapter.deleteReport(report.id);
    } catch (e) {
      if (e.kind !== "missing") { setNotice(`The report could not be deleted. ${e.message || ""}`.trim()); return false; }
    }
    setReports((rs) => rs.filter((r) => r.id !== report.id));
    if (openReportId === report.id) { setOpenReportId(null); setView("reports"); }
    announce("Report deleted");
    return true;
  };

  const openedReport = reports.find((r) => r.id === openReportId);
  const sidebarView = view === "report" ? "reports" : view === "dataset" ? "datasets" : view;
  const mobileTitle = view === "chat" ? (active?.title || "New analysis") : { home: "Home", conversations: "Conversations", datasets: "Datasets", dataset: "Dataset", reports: "Reports", report: "Report", settings: "Settings" }[view];
  const noData = datasetsStatus !== "loading" && analysable.length === 0;
  const activeDataset = active ? datasetById(active.datasetIds[0]) : null;
  const datasetGone = active && active.source === "account" && (active.dataset?.available === false || (datasetsStatus === "ready" && !activeDataset));

  const liveHome = (
    <LiveHome
      personal={personal}
      datasets={datasets}
      status={datasetsStatus}
      onRetry={loadDatasets}
      canUpload={permissions.uploadDatasets}
      canDelete={(d) => canDeleteDataset(session, d)}
      canRename={(d) => canRenameDataset(session, d)}
      canPreview={permissions.previewRows}
      onUpload={() => setUploadOpen(true)}
      onAnalyse={permissions.runAnalyses ? (id) => newAnalysis(id) : null}
      onDelete={deleteDataset}
      onRename={renameDataset}
      onOpen={(id, tab = "columns") => { setOpenDatasetId(id); setOpenDatasetTab(tab); setView("dataset"); }}
    />
  );

  const composerNote = !active ? null
    : active.source === "device" ? "Saved in this browser only. A new question starts a conversation saved to your account."
    : datasetGone ? "The dataset for this conversation is no longer available. Start a new analysis to continue."
    : `Follow-up questions use the earlier questions in this conversation. To analyse another dataset, start a new analysis.`;

  return (
    <div className={`shell ${collapsed ? "collapsed" : ""} ${drawer ? "drawer-open" : ""}`}>
      <Sidebar
        mode={adapter.mode}
        canAnalyse={permissions.runAnalyses}
        workspace={identity}
        view={sidebarView}
        collapsed={collapsed}
        onToggleCollapse={toggleCollapse}
        onNavigate={navigate}
        onNew={() => newAnalysis()}
        conversations={conversations}
        conversationsStatus={conversationsStatus}
        activeId={activeId}
        onOpenConversation={openConversation}
        counts={{}}
        onCloseDrawer={() => setDrawer(false)}
      />
      <div className="scrim" onClick={() => setDrawer(false)} />
      <main className="main">
        <div className="topbar">
          <button className="icon-btn" onClick={() => setDrawer(true)} aria-label="Open menu"><Menu size={19} /></button>
          <div className="topbar-title">{mobileTitle}</div>
        </div>
        {notice && (
          <div className="notice app-notice" role="alert">
            <div className="notice-body"><div className="notice-text">{notice}</div></div>
            <button type="button" className="btn" onClick={() => setNotice(null)}>Dismiss</button>
          </div>
        )}
        <div className="sr-only" role="status" aria-live="polite">{status?.text || ""}</div>
        {status && <div className="app-toast" aria-hidden="true"><span className="status-dot" />{status.text}</div>}
        {view === "chat" && (noData && !active ? liveHome : (
          <Workspace
            key={workspaceKey}
            conversation={active}
            datasets={analysable}
            selectedDatasets={active ? active.datasetIds : draftDatasets}
            onDatasetsChange={setConversationDatasets}
            singleDataset={!!adapter.singleDataset}
            datasetsLoaded={datasetsStatus !== "loading"}
            onOpenDatasets={() => navigate("datasets")}
            onAsk={ask}
            pending={pending && pending.conversationId === active?.id ? pending : null}
            error={error && error.conversationId === (active?.id || null) ? error : null}
            onRetry={retry}
            onRename={(t) => active && renameConversation(active.id, t)}
            onDelete={() => active && deleteConversation(active.id)}
            onOpenReport={openReport}
            onDownloadReport={downloadReport}
            onCreateReport={adapter.createReport && permissions.generateReports !== false && active && active.source === "account" ? (analysis) => createReport(active.id, analysis) : null}
            onReloadThread={active?.source === "account" ? () => loadThread(active.id) : null}
            composerNote={composerNote}
            composerLocked={!!datasetGone}
            deleteBody={active?.source === "device"
              ? "Its analyses are removed from this browser. This cannot be undone."
              : "Its questions and answers are removed from your conversations. Reports made from it stay in Reports. This cannot be undone."}
            reports={reports}
            ready={ready}
          />
        ))}
        {view === "home" && (
          <Home
            personal={personal}
            session={session}
            orgName={orgName || session?.organization?.name || ""}
            permissions={permissions}
            datasets={datasets}
            datasetsStatus={datasetsStatus}
            onRetryDatasets={loadDatasets}
            reports={reports}
            reportsStatus={reportsStatus}
            onRetryReports={loadReports}
            conversations={conversations.filter((c) => !c.saving)}
            conversationsStatus={conversationsStatus}
            onRetryConversations={loadConversationList}
            analyses={analyses}
            onRetryAnalyses={loadAnalyses}
            datasetName={datasetName}
            onOpenDataset={(id) => { setOpenDatasetId(id); setOpenDatasetTab("columns"); setView("dataset"); }}
            onOpenReport={openReport}
            onOpenConversation={openConversation}
            onNavigate={navigate}
            onNewAnalysis={() => newAnalysis()}
            onUpload={() => setUploadOpen(true)}
            onManageMembers={() => { setSettingsSection("members"); setView("settings"); }}
          />
        )}
        {view === "datasets" && liveHome}
        {view === "dataset" && openDatasetId && (
          <DatasetDetail
            personal={personal}
            key={`${openDatasetId}-${openDatasetTab}`}
            datasetId={openDatasetId}
            initialTab={openDatasetTab}
            adapter={adapter}
            permissions={permissions}
            onBack={() => setView("datasets")}
            onAnalyse={permissions.runAnalyses ? (id) => newAnalysis(id) : null}
            onDelete={deleteDataset}
            canDelete={(d) => canDeleteDataset(session, d)}
            onRename={renameDataset}
            canRename={(d) => canRenameDataset(session, d)}
            currentName={datasetById(openDatasetId)?.name || null}
          />
        )}
        {view === "conversations" && (
          <ConversationsPage
            conversations={conversations.filter((c) => !c.saving)}
            deviceConversations={deviceConversations.map(deviceEntry)}
            status={conversationsStatus}
            onRetry={loadConversationList}
            datasetName={datasetName}
            onOpen={openConversation}
            onRename={renameConversation}
            onDelete={deleteConversation}
            onNew={() => newAnalysis()}
          />
        )}
        {view === "reports" && (
          <ReportsLibrary
            personal={personal}
            reports={reports}
            status={reportsStatus}
            onRetry={loadReports}
            datasetName={datasetName}
            onOpen={openReport}
            onDownload={saveReportFile}
            onOpenDataset={(id) => { setOpenDatasetId(id); setOpenDatasetTab("columns"); setView("dataset"); }}
            findConversation={findConversation}
            onNewAnalysis={permissions.runAnalyses ? () => newAnalysis() : null}
            canManage={(r) => canManageReport(session, r)}
            onRename={renameReport}
            onDelete={deleteReport}
          />
        )}
        {view === "report" && (openedReport ? (
          <ReportDetail
            key={openedReport.id}
            report={openedReport}
            adapter={adapter}
            datasetName={datasetName}
            onBack={() => setView("reports")}
            onDownload={saveReportFile}
            onOpenDataset={(id) => { setOpenDatasetId(id); setOpenDatasetTab("columns"); setView("dataset"); }}
            conversation={findConversation(openedReport.analysisId, openedReport.conversationId)}
            canManage={canManageReport(session, openedReport)}
            onRename={renameReport}
            onDelete={deleteReport}
          />
        ) : (
          <div className="page">
            <div className="page-inner">
              <div className="ds-gone" role="alert">
                <h1>This report is no longer available</h1>
                <p>{personal ? "It may have been deleted on another device." : "It may have been deleted by someone in your organisation."}</p>
                <button type="button" className="btn" onClick={() => setView("reports")}>Back to reports</button>
              </div>
            </div>
          </div>
        ))}
        {view === "settings" && (
          <Settings
            personal={personal}
            adapter={adapter}
            session={session ? { ...session, organization: { ...session.organization, name: orgName || session.organization.name } } : null}
            permissions={permissions}
            onOrganizationRenamed={setOrgName}
            initialSection={settingsSection}
            key={`settings-${settingsSection}`}
          />
        )}
      </main>
      {/* Owned by the shell, so it stays open when a first upload switches the workspace to analysis. */}
      <UploadDialog personal={personal} open={uploadOpen} onClose={() => setUploadOpen(false)} upload={(form) => adapter.uploadDataset(form)} onUploaded={() => {
        // A first dataset leads straight to asking about it, as the first-use guide promises.
        if (view === "home" && datasets.length === 0 && permissions.runAnalyses) setView("chat");
        return loadDatasets();
      }} />
      <RenameDialog
        open={!!rename}
        title={rename?.title}
        label={rename?.label}
        initial={rename?.initial || ""}
        min={rename?.min}
        max={rename?.max}
        noun={rename?.noun}
        hint={rename?.hint}
        onSave={(value) => rename.save(value)}
        onClose={() => setRename(null)}
      />
    </div>
  );
}
