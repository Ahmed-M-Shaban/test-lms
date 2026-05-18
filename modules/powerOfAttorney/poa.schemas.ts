import { z } from "zod";
import { PoaType } from "@/enums/poa-type.enum.js";

// ── Reusable helpers ──────────────────────────────────────────────────────────

const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid ObjectId format");

// ── Create POA ────────────────────────────────────────────────────────────────
//
// MULTIPART NOTE: When this schema validates a multipart/form-data request,
// numeric fields (poaYear) and date fields (issueDate, expiryDate) arrive as
// strings in req.body after multer runs. We use z.coerce.number() and
// z.coerce.date() to handle the string→type coercion transparently.
//
// If the API is called with Content-Type: application/json (no file upload),
// the coerce validators still work correctly for properly-typed JSON values.
// The frontend team should document which content type they send.

export const createPoaSchema = z.object({
  body: z.object({
    client: objectId.describe("ObjectId of the client this POA belongs to"),
    poaNumber: z.string().trim().min(1, "رقم التوكيل مطلوب"),
    // z.coerce.number() handles string-encoded numbers from multipart forms
    poaYear: z.coerce
      .number()
      .int()
      .min(1900, "السنة غير صالحة")
      .max(new Date().getFullYear(), "السنة لا يمكن أن تكون في المستقبل"),
    notaryOffice: z.string().trim().min(2, "مكتب التوثيق مطلوب"),
    notaryOfficeCity: z.string().trim().optional(),
    governorate: objectId.optional(),
    poaType: z.enum(PoaType, {
      error: () => `نوع التوكيل يجب أن يكون: general أو special`,
    }),
    // z.coerce.date() handles ISO strings, timestamps, and Date objects
    issueDate: z.coerce.date({
      error: () => "تاريخ الإصدار غير صالح",
    }),
    expiryDate: z.coerce.date().optional().nullable(),
    scopeDescription: z.string().optional(),
    // documentFile comes from multer (req.file) — NOT in body schema.
    // The middleware layer handles it before Zod validation runs.
  }),
});

// ── Update POA ────────────────────────────────────────────────────────────────
//
// Architecture decision §4.22: `client` is IMMUTABLE after creation.
// Omitted from the update schema at both the Zod layer and the service layer.
// If a POA was linked to the wrong client, delete and recreate it.

export const updatePoaSchema = z.object({
  params: z.object({ id: objectId }),
  body: createPoaSchema.shape.body
    .omit({ client: true }) // client cannot be changed post-creation (§4.22)
    .partial(),
});

// ── Toggle Status ─────────────────────────────────────────────────────────────

export const togglePoaStatusSchema = z.object({
  params: z.object({ id: objectId }),
  body: z.object({ isActive: z.boolean() }),
});

// ── POA ID param (GET /:id, DELETE /:id) ──────────────────────────────────────

export const poaIdParamSchema = z.object({
  params: z.object({ id: objectId }),
});

// ── Inferred types ─────────────────────────────────────────────────────────────

export type CreatePoaInput = z.infer<typeof createPoaSchema>["body"];
export type UpdatePoaInput = z.infer<typeof updatePoaSchema>["body"];
