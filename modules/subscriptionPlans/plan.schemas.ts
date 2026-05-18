/**
 * modules/subscriptionPlans/plan.schemas.ts
 *
 * Zod v4 validation schemas for the SubscriptionPlan module.
 * All schemas wrap their target in { body: ... } or { params: ... }
 * to match the `validate()` middleware signature.
 */

import { z } from "zod";

// ── Create ────────────────────────────────────────────────────────────────────

export const createPlanSchema = z.object({
  body: z.object({
    name: z
      .string()
      .min(1, { message: "Plan name is required" })
      .max(50, { message: "Plan name must be 50 characters or fewer" })
      .transform((s) => s.toLowerCase().trim()),

    nameAr: z
      .string()
      .min(1, { message: "Arabic plan name is required" })
      .max(100)
      .trim(),

    monthlyPrice: z
      .number({
        error: (issue) =>
          issue.input === undefined
            ? "Monthly price is required"
            : "Invalid price",
      })
      .min(0, { message: "Price cannot be negative" }),

    annualPrice: z
      .number({
        error: (issue) =>
          issue.input === undefined
            ? "Annual price is required"
            : "Invalid price",
      })
      .min(0, { message: "Price cannot be negative" }),

    maxUsers: z
      .number({
        error: (issue) =>
          issue.input === undefined ? "maxUsers is required" : "Invalid value",
      })
      .int()
      .min(-1, { message: "Use -1 for unlimited or a positive integer" }),

    maxActiveCases: z
      .number({
        error: (issue) =>
          issue.input === undefined
            ? "maxActiveCases is required"
            : "Invalid value",
      })
      .int()
      .min(-1, { message: "Use -1 for unlimited or a positive integer" }),

    maxStorageMb: z.number().int().min(0).default(1024),

    features: z.array(z.string()).default([]),

    isDefault: z.boolean().default(false),
  }),
});

// ── Update ────────────────────────────────────────────────────────────────────

export const updatePlanSchema = z.object({
  params: z.object({
    id: z.string().length(24, { message: "Invalid plan ID" }),
  }),
  body: z.object({
    nameAr: z.string().min(1).max(100).trim().optional(),
    monthlyPrice: z.number().min(0).optional(),
    annualPrice: z.number().min(0).optional(),
    maxUsers: z.number().int().min(-1).optional(),
    maxActiveCases: z.number().int().min(-1).optional(),
    maxStorageMb: z.number().int().min(0).optional(),
    features: z.array(z.string()).optional(),
    isActive: z.boolean().optional(),
    isDefault: z.boolean().optional(),
  }),
});

// ── ID Param ──────────────────────────────────────────────────────────────────

export const planIdParamSchema = z.object({
  params: z.object({
    id: z.string().length(24, { message: "Invalid plan ID" }),
  }),
});

// ── Inferred Types ─────────────────────────────────────────────────────────────

export type CreatePlanInput = z.infer<typeof createPlanSchema>["body"];
export type UpdatePlanInput = z.infer<typeof updatePlanSchema>["body"];
