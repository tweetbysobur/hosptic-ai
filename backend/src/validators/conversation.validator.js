const { z } = require("zod");

const title = z
  .string()
  .trim()
  .min(1, "Title cannot be empty")
  .max(120, "Title must be at most 120 characters")
  .refine((v) => !/[\u0000-\u001f\u007f]/.test(v), "Title cannot contain control characters");

const createConversationSchema = z.object({ datasetId: z.string().uuid(), title: title.optional() }).strict();

const renameConversationSchema = z.object({ title }).strict();

const listConversationQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  datasetId: z.string().uuid().optional(),
});

const idParams = z.object({ id: z.string().uuid() });

module.exports = { createConversationSchema, renameConversationSchema, listConversationQuery, idParams };
