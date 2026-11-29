"use client";

import { ArrowRight, Plus, Upload, Users, RotateCcw } from "lucide-react";
import { plural } from "@/lib/format";
import { relativeTime } from "@/lib/store";
import { qualityLabel } from "./LiveHome";
import { UPLOAD_MAX_MB } from "@/lib/workspace/upload";

const ROLE_NOTE = {
  ORGANIZATION_ADMIN: "You manage this organisation's members, datasets and reports.",
  RESEARCHER: "You can upload datasets, run analyses and create reports. You manage the datasets and reports you created.",
  ANALYST: "You can run analyses on your organisation's datasets and read its reports.",
  VIEWER: "You have read-only access to your organisation's datasets and reports.",
  PERSONAL_OWNER: "Only you can see your datasets, analyses and reports.",
};

function greeting(name) {
  const h = new Date().getHours();
  const part = h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
  const first = String(name || "").trim().split(/\s+/)[0];
  return first ? `${part}, ${first}` : part;
}

const ago = (iso) => (iso ? relativeTime(iso) : "—");

// One section: heading with a link to the full page, then rows, a loading state, an error or a
// one-line empty state that says what to do next.
function Section({ title, linkLabel, onLink, status, onRetry, empty, children, count }) {
  return (
    <section className="home-sec" aria-labelledby={`home-${title}`}>
      <div className="home-sec-head">
        <h2 id={`home-${title}`}>{title}</h2>
        {onLink && count > 0 && <button type="button" className="home-link" onClick={onLink}>{linkLabel} <ArrowRight size={14} aria-hidden="true" /></button>}
      </div>
      {status === "loading" && <div role="status" aria-label={`Loading ${title.toLowerCase()}`}><div className="sk sk-line" /><div className="sk sk-line" /></div>}
      {status === "error" && (
        <p className="home-empty">{title} could not be loaded. {onRetry && <button type="button" className="home-inline" onClick={onRetry}><RotateCcw size={13} aria-hidden="true" /> Try again</button>}</p>
      )}
      {status !== "loading" && status !== "error" && (count > 0 ? <ul className="home-rows">{children}</ul> : <p className="home-empty">{empty}</p>)}
    </section>
  );
}

function Row({ title, meta, onOpen, aside = null }) {
  const body = (
    <>
      <span className="home-row-title">{title}</span>
      <span className="home-row-meta tnum">{meta}</span>
    </>
  );
  return (
    <li className="home-row">
      {onOpen ? <button type="button" className="home-row-main" onClick={onOpen}>{body}</button> : <div className="home-row-main">{body}</div>}
      {aside}
    </li>
  );
}

// The signed-in starting point. Everything shown comes from the organisation's own records:
// the dataset, report and conversation lists the workspace already loads, plus the newest analyses.
export default function Home({
  personal = false,
  session, orgName, permissions,
  datasets, datasetsStatus, onRetryDatasets,
  reports, reportsStatus, onRetryReports,
  conversations, conversationsStatus, onRetryConversations,
  analyses, onRetryAnalyses,
  datasetName, onOpenDataset, onOpenReport, onOpenConversation, onNavigate, onNewAnalysis, onUpload, onManageMembers,
}) {
  const role = session?.role;
  const me = session?.user?.id;
  const readyDatasets = datasets.filter((d) => d.status === "READY");
  const newestDatasets = [...datasets].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 4);
  const newestReports = [...reports].sort((a, b) => new Date(b.created) - new Date(a.created)).slice(0, 4);
  const myOwnUploads = datasets.filter((d) => d.uploadedById && d.uploadedById === me).length;
  const firstUse = datasetsStatus === "ready" && datasets.length === 0;
  const reportFor = (analysisId) => reports.find((r) => r.analysisId === analysisId) || null;
  const ownConversation = (id) => (id ? conversations.find((c) => c.id === id) : null);

  const actions = (
    <div className="home-actions">
      {permissions.runAnalyses && !firstUse && <button type="button" className="btn primary" onClick={onNewAnalysis}><Plus size={15} /> New analysis</button>}
      {permissions.uploadDatasets && !firstUse && <button type="button" className="btn" onClick={onUpload}><Upload size={15} /> Upload dataset</button>}
      {permissions.manageMembers && <button type="button" className="btn" onClick={onManageMembers}><Users size={15} /> Manage members</button>}
    </div>
  );

  // Totals from the list responses (datasets, reports) and the analysis list's total.
  const figures = [
    { label: "Datasets", value: datasetsStatus === "ready" ? datasets.length : null, note: datasetsStatus === "ready" && datasets.length ? `${readyDatasets.reduce((a, d) => a + (d.rowCount || 0), 0).toLocaleString()} rows in ready datasets` : null, onOpen: () => onNavigate("datasets") },
    { label: "Reports", value: reportsStatus === "ready" ? reports.length : null, note: newestReports[0] ? `Latest ${ago(newestReports[0].created).toLowerCase()}` : null, onOpen: () => onNavigate("reports") },
    // Analyses asked in a conversation are private to whoever asked them, so this counts the
    // organisation-wide analyses plus the member's own, not every analysis in the organisation.
    { label: personal ? "Your analyses" : "Analyses you can see", value: analyses.status === "ready" ? analyses.total : null, note: analyses.items[0] ? `Latest ${ago(analyses.items[0].createdAt).toLowerCase()}` : null },
  ];

  return (
    <div className="page">
      <div className="page-inner home">
        <header className="home-head">
          <div className="home-hello">
            <h1>{greeting(session?.user?.fullName)}</h1>
            <p className="home-org">{personal ? <><span>Hosptic Public</span><span aria-hidden="true">·</span><span>Private workspace</span></> : <><span>{orgName}</span><span aria-hidden="true">·</span><span>{{ ORGANIZATION_ADMIN: "Administrator", RESEARCHER: "Researcher", ANALYST: "Analyst", VIEWER: "Viewer" }[role]}</span></>}</p>
            <p className="home-note">{ROLE_NOTE[role]}{role === "RESEARCHER" && datasetsStatus === "ready" && datasets.length > 0 ? ` You have uploaded ${plural(myOwnUploads, "dataset", "datasets")}.` : ""}</p>
          </div>
          {actions}
        </header>

        {firstUse ? (
          <section className="home-first" aria-labelledby="home-first">
            <div className="home-first-head">
              <h2 id="home-first">Get started</h2>
              <p>{personal ? "Your workspace is empty." : "Your organisation has no datasets yet."} Three steps take you from a file to a PDF report.</p>
            </div>
            <ol className="home-steps">
              <li className="home-step is-current">
                <span className="home-step-dot" aria-hidden="true" />
                <div className="home-step-body">
                  <h3>Upload a dataset</h3>
                  <p>A CSV or Excel file up to {UPLOAD_MAX_MB} MB. Columns that look like personal identifiers are masked.</p>
                  {permissions.uploadDatasets
                    ? <button type="button" className="btn primary home-step-cta" onClick={onUpload}><Upload size={15} aria-hidden="true" /> Upload dataset</button>
                    : <p className="home-step-note">Uploading needs an Administrator or Researcher. Ask one of them to add the first dataset.</p>}
                </div>
              </li>
              <li className="home-step">
                <span className="home-step-dot" aria-hidden="true" />
                <div className="home-step-body">
                  <h3>Ask a question</h3>
                  <p>Hosptic picks a suitable statistical method, runs it and explains the result.</p>
                </div>
              </li>
              <li className="home-step">
                <span className="home-step-dot" aria-hidden="true" />
                <div className="home-step-body">
                  <h3>Create a report</h3>
                  <p>Under any answer, Create PDF report saves it under Reports{personal ? "" : " for everyone in the organisation"}.</p>
                </div>
              </li>
            </ol>
          </section>
        ) : (
          <>
            <dl className="home-figures">
              {figures.map((f) => (
                <div key={f.label} className="home-figure">
                  <dt>{f.label}</dt>
                  <dd className="tnum">{f.value === null ? <span className="sk sk-num" aria-label="Loading" /> : f.value.toLocaleString()}</dd>
                  {f.note && <dd className="home-figure-note">{f.note}</dd>}
                </div>
              ))}
            </dl>

            <div className="home-grid">
              <Section
                title="Recent analyses"
                status={analyses.status}
                onRetry={onRetryAnalyses}
                count={analyses.items.length}
                empty={permissions.runAnalyses ? "No analyses yet. Start one with New analysis." : personal ? "No analyses yet." : "No analyses have been run in this organisation yet."}
              >
                {analyses.items.map((a) => {
                  const conv = a.userId === me ? ownConversation(a.conversationId) : null;
                  const report = reportFor(a.id);
                  // Your own conversation first, then the report made from it, then its dataset.
                  const datasetListed = datasets.some((d) => d.id === a.datasetId && d.status !== "PROCESSING");
                  const open = conv ? () => onOpenConversation(conv.id) : report?.status === "READY" ? () => onOpenReport(report) : datasetListed ? () => onOpenDataset(a.datasetId) : null;
                  const parts = [datasetName(a.datasetId), a.status === "FAILED" ? "Not answered" : a.method, a.userId === me ? "You" : null, ago(a.createdAt)].filter(Boolean);
                  return <Row key={a.id} title={a.question} meta={parts.join(" · ")} onOpen={open} />;
                })}
              </Section>

              {permissions.conversations && (
                <Section
                  title="Your conversations"
                  linkLabel="All conversations"
                  onLink={() => onNavigate("conversations")}
                  status={conversationsStatus}
                  onRetry={onRetryConversations}
                  count={conversations.length}
                  empty="No saved conversations yet. Ask a question with New analysis and it is saved here to continue later."
                >
                  {conversations.slice(0, 4).map((c) => (
                    <Row key={c.id} title={c.title} meta={[c.dataset?.name || datasetName(c.datasetId), c.turnCount !== null ? plural(c.turnCount, "question", "questions") : null, ago(c.updatedAt)].filter(Boolean).join(" · ")} onOpen={() => onOpenConversation(c.id)} />
                  ))}
                </Section>
              )}

              <Section
                title="Recent datasets"
                linkLabel="Dataset library"
                onLink={() => onNavigate("datasets")}
                status={datasetsStatus === "refreshing" ? "ready" : datasetsStatus}
                onRetry={onRetryDatasets}
                count={newestDatasets.length}
              >
                {newestDatasets.map((d) => {
                  const q = qualityLabel(d.qualitySummary);
                  const meta = d.status === "READY"
                    ? [`${(d.rowCount ?? 0).toLocaleString()} rows`, plural(d.columnCount ?? 0, "column", "columns"), `Uploaded ${ago(d.createdAt).toLowerCase()}`].join(" · ")
                    : `${d.status === "FAILED" ? "Failed" : "Processing"} · Uploaded ${ago(d.createdAt).toLowerCase()}`;
                  return (
                    <Row
                      key={d.id}
                      title={d.name}
                      meta={meta}
                      onOpen={d.status !== "PROCESSING" ? () => onOpenDataset(d.id) : null}
                      aside={q ? <span className={`ds-quality-tag home-tag ${q.tone}`}>{q.text}</span> : null}
                    />
                  );
                })}
              </Section>

              <Section
                title="Recent reports"
                linkLabel="All reports"
                onLink={() => onNavigate("reports")}
                status={reportsStatus}
                onRetry={onRetryReports}
                count={newestReports.length}
                empty={permissions.generateReports ? "No reports yet. Under any answer, choose Create PDF report to save one here." : "No reports yet. Administrators and Researchers create them from analyses."}
              >
                {newestReports.map((r) => (
                  <Row
                    key={r.id}
                    title={r.title}
                    meta={[datasetName(r.datasetId) || r.datasetName, r.generatedBy, ago(r.created)].filter(Boolean).join(" · ")}
                    onOpen={r.status === "READY" ? () => onOpenReport(r) : null}
                  />
                ))}
              </Section>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
