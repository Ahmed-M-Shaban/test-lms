import { z } from "zod";
import { SubscriptionStatus } from "@/enums/index.js";

/**
 * modules/tenants/tenant.schemas.ts
 *
 * Zod v4 validation schemas for the Tenant module.
 *
 * Also exports `slugify` — used by TenantService to derive URL-safe slugs.
 */

// ── Utility ────────────────────────────────────────────────────────────────

/**
 * Converts a firm name to a URL-safe slug.
 * Handles Arabic and Latin characters: strips non-word chars, replaces spaces.
 *
 * Examples:
 *   "Cairo Legal Associates"  → "cairo-legal-associates"
 *   "مكتب القاهرة القانوني"   → "--------" (Arabic stripped, fallback to timestamp in service)
 *
 * Note: For Arabic firm names, the service appends a timestamp to guarantee
 * uniqueness since Arabic characters are stripped by this function.
 */
export const slugify = (name: string): string =>
  name
    .toLowerCase()
    .trim()
    .replace(/\s+/g, "-") // spaces → hyphens
    .replace(/[^\w-]/g, "") // remove non-word, non-hyphen chars (incl. Arabic)
    .replace(/^-+|-+$/g, "") // strip leading/trailing hyphens
    .replace(/-{2,}/g, "-"); // collapse multiple hyphens

// ── Create Tenant ─────────────────────────────────────────────────────────

export const createTenantSchema = z.object({
  body: z.object({
    firmName: z
      .string({
        error: (issue) =>
          issue.input === undefined
            ? "Firm name is required"
            : "Invalid firmName",
      })
      .min(2, { message: "Firm name must be at least 2 characters" })
      .max(100)
      .trim(),

    firmNameAr: z
      .string({
        error: (issue) =>
          issue.input === undefined
            ? "Arabic firm name is required"
            : "Invalid Arabic firm name",
      })
      .min(2, { message: "Arabic firm name must be at least 2 characters" })
      .max(100)
      .trim(),

    adminEmail: z
      .email({ message: "Invalid email address" })
      .toLowerCase()
      .trim(),

    adminFirstName: z
      .string({
        error: (issue) =>
          issue.input === undefined
            ? "Admin first name is required"
            : "Invalid first name",
      })
      .min(1)
      .max(50)
      .trim(),

    adminLastName: z
      .string({
        error: (issue) =>
          issue.input === undefined
            ? "Admin last name is required"
            : "Invalid last name",
      })
      .min(1)
      .max(50)
      .trim(),

    adminPhone: z
      .string()
      .min(10, { message: "Phone number must be at least 10 digits" })
      .max(15)
      .optional(),

    subscriptionPlanId: z
      .string({
        error: (issue) =>
          issue.input === undefined
            ? "Subscription plan is required"
            : "Invalid subscription plan ID",
      })
      .length(24, { message: "Invalid subscription plan ID" }),

    trialDays: z
      .number()
      .int()
      .min(1, { message: "Trial must be at least 1 day" })
      .max(90, { message: "Trial cannot exceed 90 days" })
      .default(14),
  }),
});

// ── Update Tenant ─────────────────────────────────────────────────────────

export const updateTenantSchema = z.object({
  params: z.object({
    id: z.string().length(24, { message: "Invalid tenant ID" }),
  }),
  body: z.object({
    firmName: z.string().min(2).max(100).trim().optional(),
    firmNameAr: z.string().min(2).max(100).trim().optional(),
    phone: z.string().min(10).max(15).optional(),
    address: z.string().max(300).optional(),
    subscriptionPlanId: z.string().length(24).optional(),
    subscriptionEnd: z.iso
      .datetime({ message: "Invalid date format" })
      .optional(),
  }),
});

// ── Update Tenant Status ──────────────────────────────────────────────────

export const updateTenantStatusSchema = z.object({
  params: z.object({
    id: z.string().length(24, { message: "Invalid tenant ID" }),
  }),
  body: z.object({
    status: z.enum(
      [
        SubscriptionStatus.ACTIVE,
        SubscriptionStatus.SUSPENDED,
        SubscriptionStatus.CANCELLED,
      ],
      {
        message: "Status must be one of: active, suspended, cancelled",
      },
    ),
    reason: z.string().max(500).optional(),
  }),
});

// ── List Tenants (paginated + filterable) ─────────────────────────────────

export const listTenantsSchema = z.object({
  query: z.object({
    status: z.enum(SubscriptionStatus).optional(),

    search: z.string().max(100).optional(),

    page: z.coerce.number().int().min(1).default(1),

    limit: z.coerce.number().int().min(1).max(100).default(20),
  }),
});

// ── ID Param ──────────────────────────────────────────────────────────────

export const tenantIdParamSchema = z.object({
  params: z.object({
    id: z.string().length(24, { message: "Invalid tenant ID" }),
  }),
});

// ── Inferred Types ─────────────────────────────────────────────────────────

export type CreateTenantInput = z.infer<typeof createTenantSchema>["body"];
export type UpdateTenantInput = z.infer<typeof updateTenantSchema>["body"];
export type ListTenantsQuery = z.infer<typeof listTenantsSchema>["query"];
export type UpdateStatusInput = z.infer<
  typeof updateTenantStatusSchema
>["body"];
