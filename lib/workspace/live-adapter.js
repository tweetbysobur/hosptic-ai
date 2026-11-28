// Live workspace data source for the signed-in /app route.
//
// Every call goes through lib/api/client.js to the backend contract (shared/contracts/openapi.yaml).
// The backend resolves the organisation from the session, so no organisation id is ever sent.
// Datasets, analyses, reports and conversations live on the backend. Conversations belong to the
// signed-in member; follow-up questions send the conversation id so earlier turns give context.

import { apiClient } from "../api/client.js";
import { ApiError } from "../api/errors.js";
import { analysisToResponse, toDatasetSummary, toReportEntry, toConversationEntry, REPORT_REQUEST } from "./live-mapping.js";

/** Worst severity and counts from a stored quality report, for the library list. */
export function qualitySummary(report) {
  const counts = { critical: 0, warning: 0, info: 0 };
  for (const issue of report?.issues || []) if (counts[issue?.severity] !== undefined) counts[issue.severity] += 1;
  const level = counts.critical ? "critical" : counts.warning ? "warning" : counts.info ? "info" : "clean";
  return { level, counts, duplicateRows: report?.duplicateRows ?? 0 };
}

export const LIVE_LEGACY_KEYS = ["hosptic.conversations.v1", "hosptic.reports.v1"];

const MIN_QUESTION = 5;
const MAX_QUESTION = 1000;

const DATASET_GONE = "This dataset is no longer available. It may have been deleted";
const REPORT_GONE = "This report is no longer available. It may have been deleted";
const CONVERSATION_GONE = "This conversation is no longer available. It may have been deleted";

// Turns backend errors into messages that say what to do next. `kind` lets the workspace pick the
// right state and action: rephrase, choose another dataset, sign in again, or try again.
function failure(message, kind) {
  const e = new Error(String(message || "Something went wrong").replace(/\.$/, ""));
  e.kind = kind;
  return e;
}

function friendly(error, missing = DATASET_GONE) {
  if (!(error instanceof ApiError)) return error.kind ? error : failure(error?.message, "failed");
  switch (error.code) {
    case "FORBIDDEN": return failure("Your role does not allow this. Ask an organisation administrator for access", "forbidden");
    case "UNAUTHORIZED": return failure("Your session has ended. Sign in again to continue", "session");
    case "TIMEOUT": return failure("The analysis took too long. Try a simpler question, or try again in a moment", "timeout");
    case "NETWORK_ERROR": return failure("The Hosptic service could not be reached. Check your connection and try again", "network");
    case "RATE_LIMITED": return failure("Too many requests in a short time. Wait a minute, then try again", "rate");
    case "NOT_FOUND": return failure(missing, "missing");
    case "CONFLICT": return failure(error.message || "This is still being prepared. Try again in a moment", "conflict");
    case "UNPROCESSABLE":
    case "VALIDATION_ERROR":
    case "BAD_REQUEST": return failure(error.message, "invalid");
    default: return failure(error.message, error.sessionExpired ? "session" : "failed");
  }
}

async function call(fn, missing) {
  try {
    return await fn();
  } catch (error) {
    throw friendly(error, missing);
  }
}

// Every page of a paginated list, capped so a wrong total can never loop.
async function allPages(load) {
  const first = await call(() => load(1));
  let items = [...(first?.items || [])];
  const pages = Math.min(first?.meta?.totalPages || 1, 50);
  for (let page = 2; page <= pages; page++) items = items.concat((await call(() => load(page)))?.items || []);
  return items;
}

// A dataset from the list (or PATCH) response in the shape the workspace uses. Ready datasets with
// columns get the analysis summary (variables, starter questions) built from those columns.
function datasetEntry(d) {
  if (d.status !== "READY" || !Array.isArray(d.columns)) return { ...d };
  return { ...d, ...toDatasetSummary(d), description: d.description || null, rowCount: d.rowCount, columnCount: d.columnCount, createdAt: d.createdAt };
}

function reportTitle(question) {
  const t = String(question || "Analysis report").trim().replace(/\s+/g, " ");
  return (t.length > 150 ? `${t.slice(0, 147)}...` : t).padEnd(3, ".");
}

export const liveAdapter = {
  mode: "live",
  identity: { name: "Hospital workspace", meta: "Member" },
  capabilities: { analyse: true, reports: true, conversationContext: true },
  singleDataset: true,
  storage: {
    // Conversations saved in this browser before they moved to the account. Read-only now.
    conversations: "hosptic.live.conversations.v2",
    reports: "hosptic.live.reports.v2",
  },

  // All of the organisation's datasets. The list response carries columns, uploader and quality
  // summary, so one request per page is enough. Only entries without those fields (an older
  // backend) fall back to the per-dataset detail and quality requests.
  async listDatasets() {
    const items = (await allPages((page) => apiClient.datasets.list(page))).filter((d) => d.status !== "DELETED");
    return Promise.all(items.map(async (d) => {
      if (d.status !== "READY") return { ...d };
      const needsDetail = !Array.isArray(d.columns);
      const needsQuality = d.qualitySummary === undefined;
      if (!needsDetail && !needsQuality) return datasetEntry(d);
      const [detail, quality] = await Promise.all([
        needsDetail ? apiClient.datasets.get(d.id).catch(() => null) : null,
        needsQuality ? apiClient.datasets.quality(d.id).catch(() => null) : null,
      ]);
      const base = datasetEntry(detail?.columns ? { ...d, columns: detail.columns } : d);
      return { ...base, qualitySummary: needsQuality ? (quality ? qualitySummary(quality) : null) : d.qualitySummary };
    }));
  },

  /** Dataset record with its columns, for the dataset page. */
  async getDataset(id) {
    return call(() => apiClient.datasets.get(id));
  },

  /** New name for a dataset. Returns it in the list shape. The stored file is never changed. */
  async renameDataset(id, name) {
    return datasetEntry(await call(() => apiClient.datasets.update(id, { name })));
  },

  /** First rows. Personal-data columns are masked by the backend. */
  async previewDataset(id, limit = 20) {
    return call(() => apiClient.datasets.preview(id, limit));
  },

  /** Quality report computed at upload. */
  async datasetQuality(id) {
    return call(() => apiClient.datasets.quality(id));
  },

  /** Signed URL for the original file, with the name and type the browser will save it under. */
  async datasetDownload(id) {
    const result = await call(() => apiClient.datasets.download(id));
    if (!result?.url) throw failure("The original file is not available for download", "failed");
    return { url: result.url, fileName: result.fileName || null, contentType: result.contentType || null };
  },

  async uploadDataset(form) {
    return call(() => apiClient.datasets.upload(form));
  },

  async deleteDataset(id) {
    await call(() => apiClient.datasets.remove(id));
  },

  /** Whether a message asks for a PDF of an earlier analysis instead of a new analysis. */
  isReportRequest(message) {
    return REPORT_REQUEST.test(String(message ?? ""));
  },

  async analyze({ message, datasetIds, history, datasets, conversationId }) {
    const question = String(message ?? "").trim();
    const past = Array.isArray(history) ? history : [];

    if (REPORT_REQUEST.test(question)) {
      const last = [...past].reverse().find((r) => r && r.type === "analysis" && r.analysisId);
      if (!last) throw failure("Run an analysis in this conversation first, then ask for a report of it", "invalid");
      return this.createReport(last);
    }

    const datasetId = Array.isArray(datasetIds) ? datasetIds[0] : null;
    if (!datasetId) throw failure("Choose a dataset to analyse", "missing");
    if (question.length < MIN_QUESTION) throw failure(`Write a question of at least ${MIN_QUESTION} characters`, "invalid");
    const analysis = await call(
      () => apiClient.analysis.create({ datasetId, question: question.slice(0, MAX_QUESTION), conversationId }),
      conversationId ? CONVERSATION_GONE : DATASET_GONE,
    );
    // A FAILED analysis means the question could not be answered with this dataset's columns.
    if (analysis.status === "FAILED") throw failure(analysis.errorMessage || "The analysis could not be completed", "unsupported");
    const dataset = (Array.isArray(datasets) ? datasets : []).find((d) => d.id === datasetId);
    return { ...analysisToResponse(analysis, dataset), turnContext: analysis.context || null };
  },

  /** PDF report of one completed analysis (POST /reports). `analysis` is a workspace response. */
  async createReport(analysis) {
    const report = await call(() => apiClient.reports.create({ analysisId: analysis.analysisId, title: reportTitle(analysis.question) }));
    if (report.status === "FAILED") throw failure("The report could not be generated. Try again", "failed");
    return {
      type: "report",
      dataset: analysis.dataset,
      headline: "Your PDF report is ready",
      explanation: [`It covers the analysis "${analysis.question}". It is saved under Reports for everyone in your organisation.`],
      report: toReportEntry(report, analysis.dataset?.name),
    };
  },

  /** The latest analyses in the organisation and how many there are in total. */
  async recentAnalyses(limit = 5) {
    const page = await call(() => apiClient.analysis.list(limit));
    return {
      total: page?.meta?.total ?? (page?.items || []).length,
      items: (page?.items || []).map((a) => ({
        id: a.id,
        question: a.question,
        status: a.status,
        datasetId: a.datasetId,
        userId: a.userId,
        conversationId: a.conversationId || null,
        method: a.methodology?.name || null,
        createdAt: a.createdAt,
      })),
    };
  },

  // Saved conversations of the signed-in member, newest activity first.
  async listConversations() {
    return (await allPages((page) => apiClient.conversations.list(page))).map(toConversationEntry);
  },
  /** One conversation with every turn, each in the GET /analysis/:id shape. */
  async getConversation(id) {
    return call(() => apiClient.conversations.get(id), CONVERSATION_GONE);
  },
  async createConversation(datasetId) {
    return toConversationEntry(await call(() => apiClient.conversations.create({ datasetId })));
  },
  async renameConversation(id, title) {
    return toConversationEntry(await call(() => apiClient.conversations.rename(id, title), CONVERSATION_GONE));
  },
  async deleteConversation(id) {
    await call(() => apiClient.conversations.remove(id), CONVERSATION_GONE);
  },

  // Organisation and members (administrators manage; everyone can read the organisation).
  async getOrganization() {
    return call(() => apiClient.organization.get());
  },
  async updateOrganization(fields) {
    return call(() => apiClient.organization.update(fields));
  },
  async listMembers() {
    return call(() => apiClient.members.list());
  },
  async addMember({ email, role }) {
    try {
      return await apiClient.members.add({ email, role });
    } catch (error) {
      if (error instanceof ApiError && error.code === "NOT_FOUND") throw failure("No Hosptic account uses this email. Ask the person to create an account first, then add them", "missing");
      if (error instanceof ApiError && error.code === "CONFLICT") throw failure("This person is already a member of your organisation", "invalid");
      throw friendly(error);
    }
  },
  async updateMember(id, fields) {
    return call(() => apiClient.members.update(id, fields));
  },
  async removeMember(id) {
    await call(() => apiClient.members.remove(id));
  },

  // Every report. The list carries the question, method, dataset and author of each one, so an
  // analysis is read separately only for entries from an older backend without those fields.
  async listReports() {
    const items = await allPages((page) => apiClient.reports.list(page));
    const missing = [...new Set(items.filter((r) => r.analysis === undefined).map((r) => r.analysisId).filter(Boolean))];
    const analyses = Object.fromEntries(await Promise.all(missing.map(async (id) => [id, await apiClient.analysis.get(id).catch(() => null)])));
    return items.map((r) => {
      const entry = toReportEntry(r);
      const a = analyses[r.analysisId];
      return a ? { ...entry, question: a.question || null, method: a.methodology?.name || null, datasetId: a.datasetId || null, conversationId: a.conversationId || null } : entry;
    });
  },

  /** New title. The backend renders the PDF again with it and keeps the date and author. */
  async renameReport(id, title) {
    return toReportEntry(await call(() => apiClient.reports.update(id, { title }), REPORT_GONE));
  },
  async deleteReport(id) {
    await call(() => apiClient.reports.remove(id), REPORT_GONE);
  },

  async downloadReport(report) {
    return call(() => apiClient.reports.download(report.id), REPORT_GONE);
  },

  // Earlier builds kept conversations computed from bundled sample data under these keys.
  // They are removed so sample results never appear in a hospital's workspace.
  purgeLegacy() {
    try {
      for (const key of LIVE_LEGACY_KEYS) window.localStorage.removeItem(key);
    } catch {}
  },
};
