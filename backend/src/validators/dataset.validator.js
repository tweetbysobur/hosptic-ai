const { z } = require("zod");

const uploadFieldsSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  description: z.string().trim().max(1000).optional(),
});

// Names follow the upload rules: 1 to 160 characters after trimming, no control characters.
const datasetName = z
  .string()
  .trim()
  .min(1, "Name cannot be empty")
  .max(160, "Name must be at most 160 characters")
  .refine((v) => !/[\u0000-\u001f\u007f]/.test(v), "Name cannot contain control characters");

const updateDatasetSchema = z
  .object({
    name: datasetName.optional(),
    description: z.string().trim().max(1000).optional(),
  })
  .strict()
  .refine((v) => v.name !== undefined || v.description !== undefined, "Send a name or a description to change");

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

const idParams = z.object({ id: z.string().uuid() });

const previewQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

module.exports = { uploadFieldsSchema, updateDatasetSchema, listQuerySchema, idParams, previewQuerySchema };
