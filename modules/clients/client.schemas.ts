import { z } from "zod";
import { ClientType } from "@/enums/client-type.enum.js";
import { caseQuerySchema } from "../cases/case.schemas.js";

// ── Reusable helpers ──────────────────────────────────────────────────────────

/** 24-character hex MongoDB ObjectId string */
const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid ObjectId format");

// ── Base object ───────────────────────────────────────────────────────────────

const clientBodyBase = z.object({
  fullNameAr: z
    .string({ error: () => "Arabic name is required" })
    .trim()
    .min(2, "الاسم بالعربي مطلوب"),
  fullNameEn: z.string().trim().optional(),
  clientType: z.enum(ClientType).default(ClientType.INDIVIDUAL),
  // 14-digit Egyptian National ID — optional, validated only when present
  nationalId: z
    .string()
    .trim()
    .length(14, "الرقم القومي يجب أن يتكون من 14 رقماً")
    .regex(/^\d{14}$/, "الرقم القومي يجب أن يحتوي على أرقام فقط")
    .optional(),
  // .optional(),
  phone: z
    .string()
    .trim()
    .min(10, "رقم الهاتف يجب أن يتكون من 10 أرقام على الأقل"),
  phone2: z.string().trim().optional(),
  email: z.email("بريد إلكتروني غير صالح").optional().or(z.literal("")),
  address: z.string().trim().optional(),
  governorate: objectId.optional(),
  // Company-specific — required when clientType === 'company' (enforced via superRefine)
  companyName: z.string().trim().optional(),
  taxId: z.string().trim().optional(),
  assignedLawyer: objectId.optional(),
  notes: z.string().optional(),
});

// ── Create Client ─────────────────────────────────────────────────────────────

export const createClientSchema = z.object({
  body: clientBodyBase.superRefine((data, ctx) => {
    if (data.clientType === ClientType.COMPANY && !data.companyName) {
      ctx.addIssue({
        code: "custom",
        path: ["companyName"],
        message: "اسم الشركة مطلوب للعملاء من نوع شركة.",
      });
    }
  }),
});

// ── Update Client ─────────────────────────────────────────────────────────────

export const updateClientSchema = z.object({
  params: z.object({ id: objectId }),
  body: clientBodyBase.partial().superRefine((data, ctx) => {
    // Only enforce companyName if clientType is being explicitly set to company
    if (data.clientType === ClientType.COMPANY && !data.companyName) {
      ctx.addIssue({
        code: "custom",
        path: ["companyName"],
        message: "اسم الشركة مطلوب للعملاء من نوع شركة.",
      });
    }
  }),
});

// ── Toggle Status ─────────────────────────────────────────────────────────────

export const toggleClientStatusSchema = z.object({
  params: z.object({ id: objectId }),
  body: z.object({ isActive: z.boolean() }),
});

// ── Client ID param (GET /:id, DELETE /:id) ───────────────────────────────────

export const clientIdParamSchema = z.object({
  params: z.object({ id: objectId }),
});

// ── Client ID param for nested POA route (GET /:clientId/poas) ───────────────

export const clientPoaParamSchema = z.object({
  params: z.object({ clientId: objectId }),
});

// ── Client ID param and Case query for nested CASE route (GET /:clientId/cases) ───────────────

export const clientCasesSchema = z.object({
  params: z.object({
    clientId: objectId,
  }),
  query: caseQuerySchema.shape.query,
});

// ── Inferred types ─────────────────────────────────────────────────────────────

export type CreateClientInput = z.infer<typeof createClientSchema>["body"];
export type UpdateClientInput = z.infer<typeof updateClientSchema>["body"];
