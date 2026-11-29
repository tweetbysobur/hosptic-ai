const { randomUUID } = require("crypto");
const { withTenant } = require("../db/tenant");
const { getPrisma } = require("../db/prisma");
const { getStorage, reportKey } = require("../storage");
const { recordAudit } = require("./audit.service");
const { renderReportPdf } = require("./report-renderer");
const { METHOD_NAMES } = require("../analytics/engine");
const { paginate, pageMeta } = require("../utils/http");
const { notFound, unprocessable, forbidden, conflict } = require("../utils/AppError");
const { safeFileName } = require("../utils/filename");
const logger = require("../utils/logger");
const { visibleTo } = require("./visibility");

// List and detail views read only these fields. Analysis results are not loaded.
const REPORT_SELECT = {
  id: true,
  organizationId: true,
  analysisId: true,
  generatedById: true,
  title: true,
  status: true,
  storageKey: true,
  createdAt: true,
  updatedAt: true,
  generatedBy: { select: { id: true, fullName: true } },
  analysis: {
    select: {
      id: true,
      question: true,
      analysisType: true,
      status: true,
      conversationId: true,
      userId: true,
      createdAt: true,
      dataset: { select: { id: true, name: true, fileType: true, rowCount: true, columnCount: true, deletedAt: true } },
    },
  },
};

// A report is shared with the organisation. The conversation its analysis came from is private,
// so the link to it is returned only to that analysis's creator.
const reportView = (r, auth) => ({
  id: r.id,
  analysisId: r.analysisId,
  title: r.title,
  status: r.status,
  generatedById: r.generatedById,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
  downloadPath: r.status === "READY" ? `/api/v1/reports/${r.id}/download` : null,
  fileName: safeFileName(r.title, "PDF", "hosptic-report"),
  generatedBy: r.generatedBy ? { id: r.generatedBy.id, fullName: r.generatedBy.fullName } : undefined,
  analysis: r.analysis
    ? {
        id: r.analysis.id,
        question: r.analysis.question,
        analysisType: r.analysis.analysisType,
        method: METHOD_NAMES[r.analysis.analysisType] || null,
        status: r.analysis.status,
        conversationId: auth && r.analysis.userId === auth.userId ? r.analysis.conversationId : null,
        createdAt: r.analysis.createdAt,
      }
    : undefined,
  dataset:
    r.analysis && r.analysis.dataset
      ? {
          id: r.analysis.dataset.id,
          name: r.analysis.dataset.name,
          fileType: r.analysis.dataset.fileType,
          rowCount: r.analysis.dataset.rowCount,
          columnCount: r.analysis.dataset.columnCount,
          available: r.analysis.dataset.deletedAt === null,
        }
      : undefined,
});

/**
 * Loads everything the PDF needs for one analysis inside the caller's tenant.
 * newReport: a report may be made only from an analysis the caller can read (organisation-wide, or
 * their own private one). Re-rendering an existing report on rename reads the analysis it was made
 * from, whoever owns it: that content is already in the shared PDF.
 */
async function loadReportContext(tx, auth, analysisId, { newReport = false } = {}) {
  const analysis = await tx.analysis.findFirst({
    where: newReport ? { id: analysisId, ...visibleTo(auth) } : { id: analysisId, organizationId: auth.organizationId },
    include: { result: true, dataset: true },
  });
  if (!analysis) throw notFound("Analysis not found");
  if (analysis.status !== "COMPLETED" || !analysis.result) {
    throw unprocessable("Reports can only be generated for completed analyses");
  }
  const organization = await tx.organization.findUnique({ where: { id: auth.organizationId } });
  return { analysis, organization };
}

function renderFor({ analysis, organization }, { title, generatedAt, generatedBy }) {
  return renderReportPdf({
    title,
    generatedAt,
    generatedBy,
    organization: { name: organization.name },
    dataset: {
      name: analysis.dataset.name,
      rowCount: analysis.dataset.rowCount,
      columnCount: analysis.dataset.columnCount,
      fileType: analysis.dataset.fileType,
    },
    analysis: {
      question: analysis.question,
      methodology: analysis.result.methodology,
      results: analysis.result.statisticalResults,
      interpretation: analysis.result.interpretation,
      assumptions: analysis.result.assumptions,
      limitations: analysis.result.limitations,
      visualizationData: analysis.result.visualizationData,
    },
  });
}

async function userName(userId) {
  const user = await getPrisma().user.findUnique({ where: { id: userId }, select: { fullName: true } });
  return user ? user.fullName : "Unknown user";
}

async function selectReport(tx, auth, id) {
  const report = await tx.report.findFirst({ where: { id, organizationId: auth.organizationId }, select: REPORT_SELECT });
  if (!report) throw notFound("Report not found");
  return report;
}

/** Administrators may change any report. Researchers only the ones they generated. */
function assertCanManageReport(auth, report, verb) {
  if (auth.role === "ORGANIZATION_ADMIN") return;
  if ((auth.role === "RESEARCHER" || auth.role === "PERSONAL_OWNER") && report.generatedById === auth.userId) return;
  throw forbidden(`Researchers can ${verb} only the reports they generated`);
}

async function createReport(auth, { analysisId, title }) {
  const context = await withTenant(auth.organizationId, async (tx) => {
    const loaded = await loadReportContext(tx, auth, analysisId, { newReport: true });
    const report = await tx.report.create({
      data: {
        id: randomUUID(),
        organizationId: auth.organizationId,
        analysisId: loaded.analysis.id,
        generatedById: auth.userId,
        title,
        status: "PENDING",
      },
    });
    return { ...loaded, report };
  }, auth.userId);

  const storageKey = reportKey(auth.organizationId, context.report.id);
  try {
    const pdf = await renderFor(context, {
      title,
      generatedAt: context.report.createdAt.toISOString(),
      generatedBy: await userName(auth.userId),
    });
    await getStorage().put(storageKey, pdf, "application/pdf");
    return await withTenant(auth.organizationId, async (tx) => {
      await tx.report.update({ where: { id: context.report.id }, data: { status: "READY", storageKey } });
      await recordAudit(tx, {
        organizationId: auth.organizationId,
        userId: auth.userId,
        action: "report.generated",
        resourceType: "Report",
        resourceId: context.report.id,
        metadata: { analysisId: context.analysis.id },
      });
      return reportView(await selectReport(tx, auth, context.report.id), auth);
    }, auth.userId);
  } catch (err) {
    logger.error("report.failed", { reportId: context.report.id, category: (err && (err.code || err.name)) || "unknown" });
    return withTenant(auth.organizationId, async (tx) => {
      await tx.report.update({ where: { id: context.report.id }, data: { status: "FAILED" } });
      return reportView(await selectReport(tx, auth, context.report.id), auth);
    }, auth.userId);
  }
}

async function listReports(auth, query) {
  const { page, pageSize, skip, take } = paginate(query);
  return withTenant(auth.organizationId, async (tx) => {
    const where = {
      organizationId: auth.organizationId,
      ...(query.datasetId ? { analysis: { datasetId: query.datasetId } } : {}),
    };
    const [items, total] = await Promise.all([
      tx.report.findMany({ where, orderBy: { createdAt: "desc" }, skip, take, select: REPORT_SELECT }),
      tx.report.count({ where }),
    ]);
    return { items: items.map((r) => reportView(r, auth)), meta: pageMeta({ page, pageSize }, total) };
  }, auth.userId);
}

async function getReport(auth, id) {
  return withTenant(auth.organizationId, async (tx) => reportView(await selectReport(tx, auth, id), auth), auth.userId);
}

/**
 * Renames a report. The title is printed in the PDF, so a ready report is rendered again from the
 * stored analysis with the new title, keeping the original generation date and author. The new PDF
 * replaces the old one at the same storage key before the title changes in the database.
 */
async function renameReport(auth, id, { title }) {
  const prepared = await withTenant(auth.organizationId, async (tx) => {
    const report = await selectReport(tx, auth, id);
    assertCanManageReport(auth, report, "rename");
    if (report.status === "PENDING") throw conflict("This report is still being generated");
    if (report.status !== "READY") return { report, context: null };
    return { report, context: await loadReportContext(tx, auth, report.analysisId) };
  }, auth.userId);

  const { report, context } = prepared;
  if (context && report.storageKey) {
    const pdf = await renderFor(context, {
      title,
      generatedAt: report.createdAt.toISOString(),
      generatedBy: report.generatedBy ? report.generatedBy.fullName : await userName(report.generatedById),
    });
    await getStorage().put(report.storageKey, pdf, "application/pdf");
  }

  return withTenant(auth.organizationId, async (tx) => {
    const result = await tx.report.updateMany({ where: { id: report.id, organizationId: auth.organizationId }, data: { title } });
    if (result.count !== 1) throw notFound("Report not found");
    await recordAudit(tx, {
      organizationId: auth.organizationId,
      userId: auth.userId,
      action: "report.renamed",
      resourceType: "Report",
      resourceId: report.id,
      metadata: { previousTitle: report.title },
    });
    return reportView(await selectReport(tx, auth, report.id), auth);
  }, auth.userId);
}

/**
 * Deletes a report record and its PDF. The analysis it was made from is kept.
 * The file is removed inside the database transaction, as its last step: if storage fails the
 * transaction rolls back and the report stays, so no record ever points at a removed file
 * without the caller seeing an error, and no file is left behind once the record is gone.
 */
async function deleteReport(auth, id) {
  return withTenant(auth.organizationId, async (tx) => {
    const report = await selectReport(tx, auth, id);
    assertCanManageReport(auth, report, "delete");
    if (report.status === "PENDING") throw conflict("This report is still being generated");
    const result = await tx.report.deleteMany({ where: { id: report.id, organizationId: auth.organizationId } });
    if (result.count !== 1) throw notFound("Report not found");
    await recordAudit(tx, {
      organizationId: auth.organizationId,
      userId: auth.userId,
      action: "report.deleted",
      resourceType: "Report",
      resourceId: report.id,
      metadata: { title: report.title, analysisId: report.analysisId },
    });
    // Reports that failed may have no file. The key is always this organisation's, built by the server.
    const key = report.storageKey || reportKey(auth.organizationId, report.id);
    await getStorage().remove(key);
    return { id: report.id, deleted: true };
  }, auth.userId);
}

async function downloadReport(auth, id) {
  const report = await withTenant(auth.organizationId, async (tx) => {
    const found = await tx.report.findFirst({ where: { id, organizationId: auth.organizationId } });
    if (!found) throw notFound("Report not found");
    if (found.status !== "READY" || !found.storageKey) throw unprocessable("This report is not ready for download");
    await recordAudit(tx, {
      organizationId: auth.organizationId,
      userId: auth.userId,
      action: "report.downloaded",
      resourceType: "Report",
      resourceId: found.id,
    });
    return found;
  }, auth.userId);
  const buffer = await getStorage().get(report.storageKey);
  return { buffer, filename: safeFileName(report.title, "PDF", "hosptic-report") };
}

module.exports = { createReport, listReports, getReport, renameReport, deleteReport, downloadReport, reportView };
