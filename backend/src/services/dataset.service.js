const path = require("path");
const { randomUUID } = require("crypto");
const { withTenant } = require("../db/tenant");
const { getStorage, datasetKey } = require("../storage");
const { parseFile, detectFileType } = require("./file-parser");
const { buildQualityReport, profileTable } = require("../analytics/quality");
const { recordAudit } = require("./audit.service");
const { paginate, pageMeta } = require("../utils/http");
const { notFound, forbidden, unprocessable } = require("../utils/AppError");
const logger = require("../utils/logger");
const { isMissing } = require("../analytics/columns");
const { safeFileName, contentDisposition, contentTypeFor } = require("../utils/filename");

const datasetView = (d) => ({
  id: d.id,
  name: d.name,
  description: d.description,
  originalFileName: d.originalFileName,
  fileType: d.fileType,
  fileSize: d.fileSize,
  rowCount: d.rowCount,
  columnCount: d.columnCount,
  status: d.status,
  uploadedById: d.uploadedById,
  createdAt: d.createdAt,
  updatedAt: d.updatedAt,
});

/**
 * Small summary of the stored quality report for list views: the worst severity, counts per
 * severity and duplicate rows. The full report stays behind GET /datasets/:id/quality.
 */
function qualitySummary(report) {
  if (!report || typeof report !== "object") return null;
  const counts = { critical: 0, warning: 0, info: 0 };
  for (const issue of Array.isArray(report.issues) ? report.issues : []) {
    if (issue && Object.prototype.hasOwnProperty.call(counts, issue.severity)) counts[issue.severity] += 1;
  }
  const level = counts.critical ? "critical" : counts.warning ? "warning" : counts.info ? "info" : "clean";
  return {
    level,
    counts,
    issueCount: counts.critical + counts.warning + counts.info,
    duplicateRows: Number(report.duplicateRows) || 0,
    malformedRows: Number(report.malformedRows) || 0,
  };
}

const uploaderView = (u) => (u ? { id: u.id, fullName: u.fullName } : null);

// Fields read for list and detail views. The quality report is read only to build its summary.
const DATASET_SELECT = {
  id: true,
  organizationId: true,
  uploadedById: true,
  name: true,
  description: true,
  originalFileName: true,
  fileType: true,
  fileSize: true,
  rowCount: true,
  columnCount: true,
  status: true,
  qualityReport: true,
  createdAt: true,
  updatedAt: true,
  uploadedBy: { select: { id: true, fullName: true } },
  columns: {
    orderBy: { position: "asc" },
    select: { columnName: true, position: true, inferredType: true, missingCount: true, uniqueCount: true, isSensitive: true },
  },
};

const datasetListView = (d) => ({
  ...datasetView(d),
  uploadedBy: uploaderView(d.uploadedBy),
  columns: (d.columns || []).map(columnView),
  qualitySummary: qualitySummary(d.qualityReport),
});

const columnView = (c) => ({
  name: c.columnName,
  position: c.position,
  inferredType: c.inferredType,
  missingCount: c.missingCount,
  uniqueCount: c.uniqueCount,
  isSensitive: c.isSensitive,
});

async function uploadDataset(auth, { buffer, originalName, name, description }) {
  const fileType = detectFileType(buffer, originalName);
  const table = await parseFile(buffer, fileType);
  const columns = profileTable(table);
  const quality = buildQualityReport(table, columns);

  const datasetId = randomUUID();
  const storageKey = datasetKey(auth.organizationId, datasetId, fileType === "CSV" ? "csv" : "xlsx");
  await getStorage().put(storageKey, buffer);

  try {
    const dataset = await withTenant(
      auth.organizationId,
      async (tx) => {
        const created = await tx.dataset.create({
          data: {
            id: datasetId,
            organizationId: auth.organizationId,
            uploadedById: auth.userId,
            name: name || path.parse(originalName).name.slice(0, 160),
            description: description || null,
            originalFileName: path.basename(originalName).slice(0, 255),
            storageKey,
            fileType,
            fileSize: buffer.length,
            rowCount: table.rowCount,
            columnCount: table.columnCount,
            status: "READY",
            qualityReport: quality,
          },
        });
        await tx.datasetColumn.createMany({
          data: columns.map((col, index) => ({
            organizationId: auth.organizationId,
            datasetId,
            position: index,
            columnName: col.columnName,
            inferredType: col.inferredType,
            missingCount: col.missingCount,
            uniqueCount: col.uniqueCount,
            isSensitive: col.isSensitive,
          })),
        });
        await recordAudit(tx, {
          organizationId: auth.organizationId,
          userId: auth.userId,
          action: "dataset.uploaded",
          resourceType: "Dataset",
          resourceId: datasetId,
          metadata: { fileType, rowCount: table.rowCount, columnCount: table.columnCount },
        });
        return created;
      },
      auth.userId
    );
    return { ...datasetView(dataset), columns: columns.map((c, i) => columnView({ ...c, position: i })), quality };
  } catch (err) {
    await getStorage().remove(storageKey).catch((cleanupErr) => logger.error("storage.cleanup_failed", { category: cleanupErr.code || cleanupErr.name }));
    throw err;
  }
}

async function listDatasets(auth, query) {
  const { page, pageSize, skip, take } = paginate(query);
  return withTenant(
    auth.organizationId,
    async (tx) => {
      const where = { organizationId: auth.organizationId, deletedAt: null };
      const [items, total] = await Promise.all([
        tx.dataset.findMany({ where, orderBy: { createdAt: "desc" }, skip, take, select: DATASET_SELECT }),
        tx.dataset.count({ where }),
      ]);
      return { items: items.map(datasetListView), meta: pageMeta({ page, pageSize }, total) };
    },
    auth.userId
  );
}

async function findActiveDataset(tx, auth, id) {
  const dataset = await tx.dataset.findFirst({
    where: { id, organizationId: auth.organizationId, deletedAt: null },
    include: { columns: { orderBy: { position: "asc" } } },
  });
  if (!dataset) throw notFound("Dataset not found");
  return dataset;
}

async function getDataset(auth, id) {
  return withTenant(auth.organizationId, async (tx) => {
    const dataset = await tx.dataset.findFirst({
      where: { id, organizationId: auth.organizationId, deletedAt: null },
      select: DATASET_SELECT,
    });
    if (!dataset) throw notFound("Dataset not found");
    return datasetListView(dataset);
  }, auth.userId);
}

/** Administrators may change any dataset. Researchers only the ones they uploaded. */
function assertCanManageDataset(auth, dataset, verb) {
  if (auth.role === "ORGANIZATION_ADMIN") return;
  if ((auth.role === "RESEARCHER" || auth.role === "PERSONAL_OWNER") && dataset.uploadedById === auth.userId) return;
  throw forbidden(`Researchers can ${verb} only the datasets they uploaded`);
}

/**
 * Renames a dataset and optionally changes its description. Only these two fields change.
 * The stored file, columns and quality report are left as they are.
 */
async function updateDataset(auth, id, { name, description }) {
  return withTenant(auth.organizationId, async (tx) => {
    const dataset = await findActiveDataset(tx, auth, id);
    assertCanManageDataset(auth, dataset, "rename");
    const data = {};
    if (name !== undefined) data.name = name;
    if (description !== undefined) data.description = description === "" ? null : description;
    // Scoped by organisation as well as id, so the write cannot reach another tenant even without RLS.
    const result = await tx.dataset.updateMany({ where: { id: dataset.id, organizationId: auth.organizationId, deletedAt: null }, data });
    if (result.count !== 1) throw notFound("Dataset not found");
    await recordAudit(tx, {
      organizationId: auth.organizationId,
      userId: auth.userId,
      action: "dataset.updated",
      resourceType: "Dataset",
      resourceId: dataset.id,
      metadata: { fields: Object.keys(data), previousName: dataset.name },
    });
    const updated = await tx.dataset.findFirst({ where: { id: dataset.id, organizationId: auth.organizationId }, select: DATASET_SELECT });
    return datasetListView(updated);
  }, auth.userId);
}

async function deleteDataset(auth, id) {
  const storageKey = await withTenant(auth.organizationId, async (tx) => {
    const dataset = await findActiveDataset(tx, auth, id);
    assertCanManageDataset(auth, dataset, "delete");
    await tx.dataset.update({
      where: { id: dataset.id },
      data: { status: "DELETED", deletedAt: new Date() },
    });
    await recordAudit(tx, {
      organizationId: auth.organizationId,
      userId: auth.userId,
      action: "dataset.deleted",
      resourceType: "Dataset",
      resourceId: dataset.id,
    });
    return dataset.storageKey;
  }, auth.userId);

  // Analyses and reports are kept. Only the raw file is removed from storage.
  await getStorage().remove(storageKey).catch((err) => logger.error("storage.remove_failed", { category: err.code || err.name }));
  return { id, deleted: true };
}

async function loadStoredTable(dataset) {
  const buffer = await getStorage().get(dataset.storageKey);
  return parseFile(buffer, dataset.fileType);
}

async function previewDataset(auth, id, limit) {
  const dataset = await withTenant(auth.organizationId, (tx) => findActiveDataset(tx, auth, id), auth.userId);
  if (dataset.status !== "READY") throw unprocessable("Dataset is not ready");
  const table = await loadStoredTable(dataset);
  const sensitive = new Set(dataset.columns.filter((c) => c.isSensitive).map((c) => c.columnName));
  const rows = [];
  for (let r = 0; r < Math.min(limit, table.rowCount); r += 1) {
    rows.push(
      Object.fromEntries(
        table.headers.map((h) => {
          const raw = table.df.column(h).values[r];
          if (sensitive.has(h)) return [h, "[masked]"];
          return [h, isMissing(raw) ? null : String(raw)];
        })
      )
    );
  }
  return { headers: table.headers, rows, maskedColumns: [...sensitive], totalRows: table.rowCount };
}

async function getQuality(auth, id) {
  return withTenant(auth.organizationId, async (tx) => {
    const dataset = await findActiveDataset(tx, auth, id);
    if (!dataset.qualityReport) throw notFound("Quality report not available");
    return { datasetId: dataset.id, ...dataset.qualityReport };
  }, auth.userId);
}

async function getDownloadUrl(auth, id) {
  const dataset = await withTenant(auth.organizationId, async (tx) => {
    const found = await findActiveDataset(tx, auth, id);
    await recordAudit(tx, {
      organizationId: auth.organizationId,
      userId: auth.userId,
      action: "dataset.download_requested",
      resourceType: "Dataset",
      resourceId: found.id,
    });
    return found;
  }, auth.userId);
  const fileName = safeFileName(dataset.originalFileName || dataset.name, dataset.fileType, "dataset");
  const contentType = contentTypeFor(dataset.fileType);
  const url = await getStorage().signedUrl(dataset.storageKey, 300, {
    contentDisposition: contentDisposition(fileName),
    contentType,
  });
  return { url, expiresInSeconds: 300, fileName, contentType };
}

module.exports = {
  uploadDataset,
  listDatasets,
  getDataset,
  updateDataset,
  qualitySummary,
  deleteDataset,
  previewDataset,
  getQuality,
  getDownloadUrl,
  loadStoredTable,
  findActiveDataset,
};
