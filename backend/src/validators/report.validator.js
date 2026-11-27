const { z } = require("zod");

const createReportSchema = z.object({
  analysisId: z.string().uuid(),
  title: z.string().trim().min(3).max(160).default("Statistical analysis report"),
});

const reportTitle = z
  .string()
  .trim()
  .min(3, "Title must be at least 3 characters")
  .max(160, "Title must be at most 160 characters")
  .refine((v) => !/[\u0000-\u001f\u007f]/.test(v), "Title cannot contain control characters");

const renameReportSchema = z.object({ title: reportTitle }).strict();

const listReportQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  datasetId: z.string().uuid().optional(),
});

const idParams = z.object({ id: z.string().uuid() });

module.exports = { createReportSchema, renameReportSchema, listReportQuery, idParams };
