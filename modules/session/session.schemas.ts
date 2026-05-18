import { z } from "zod";
import { SessionStatus } from "../../enums/session-status.enum.js";

// ── Reusable helpers ──────────────────────────────────────────────────────────

/** 24-character hex MongoDB ObjectId string */
const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid ObjectId format");

// ── CREATE SESSION ────────────────────────────────────────────────────────────

export const createSessionSchema = z.object({
  body: z.object({
    case: objectId,
    hearingDate: z.coerce.date().refine((d) => d > new Date(), {
      message: "تاريخ الجلسة يجب أن يكون في المستقبل",
    }),
    court: objectId,
    department: objectId.optional(),
    courtRoom: z.string().trim().optional(),
    notes: z.string().optional(),
  }),
});

// ── UPDATE SESSION (non-status fields only) ───────────────────────────────────
//
// `case` is immutable after creation — omitted entirely.
// Status changes go through the dedicated PATCH /:id/outcome endpoint.
// hearingDate on an update is not restricted to future only — a lawyer may need
// to correct a past mis-entry. Business validation (if needed) is at UX layer.

export const updateSessionSchema = z.object({
  params: z.object({ id: objectId }),
  body: z.object({
    hearingDate: z.coerce.date().optional(),
    court: objectId.optional(),
    department: objectId.optional(),
    courtRoom: z.string().trim().optional(),
    notes: z.string().optional(),
  }),
});

// ── RECORD OUTCOME ────────────────────────────────────────────────────────────
//
// TD-18 pattern: extract the base z.object() before calling superRefine().
// This allows the schema to remain a ZodObject for potential future .partial()
// or .omit() calls — ZodEffects (the result of superRefine) has no .partial().
//
// Business rules enforced by superRefine:
//   1. outcome text is required when transitioning to 'attended' or 'adjourned'
//   2. nextHearingDate may only be set when transitioning to 'adjourned' or 'postponed'
//   3. nextHearingDate must be in the future (server-side, timezone-agnostic check)

const recordOutcomeBodyBase = z.object({
  status: z.enum(SessionStatus, {
    message:
      "حالة الجلسة غير صالحة. القيم المقبولة: scheduled, attended, adjourned, postponed, cancelled",
  }),
  outcome: z.string().trim().optional(),
  nextHearingDate: z.coerce.date().optional(),
  adjournmentReason: z.string().trim().optional(),
  /**
   * attendedBy — optional override for who attended the session.
   * Defaults to req.user._id in the service if not provided.
   * Only relevant when transitioning to 'attended'.
   */
  attendedBy: objectId.optional(),
});

export const recordOutcomeSchema = z.object({
  params: z.object({ id: objectId }),
  body: recordOutcomeBodyBase.superRefine((data, ctx) => {
    // Rule 1: outcome is required when marking a session as attended or adjourned
    const requiresOutcome: SessionStatus[] = [
      SessionStatus.ATTENDED,
      SessionStatus.ADJOURNED,
    ];

    if (requiresOutcome.includes(data.status) && !data.outcome?.trim()) {
      ctx.addIssue({
        code: "custom",
        path: ["outcome"],
        message: "وصف ما تم في الجلسة مطلوب عند تسجيل الحضور أو التأجيل",
      });
    }

    // Rule 2: nextHearingDate is only valid on adjourned or postponed transitions
    const allowsNextDate: SessionStatus[] = [
      SessionStatus.ADJOURNED,
      SessionStatus.POSTPONED,
    ];
    if (data.nextHearingDate && !allowsNextDate.includes(data.status)) {
      ctx.addIssue({
        code: "custom",
        path: ["nextHearingDate"],
        message:
          "تاريخ الجلسة القادمة لا يمكن تحديده إلا عند التأجيل أو الإرجاء",
      });
    }

    // Rule 3: nextHearingDate must be in the future
    if (data.nextHearingDate && data.nextHearingDate <= new Date()) {
      ctx.addIssue({
        code: "custom",
        path: ["nextHearingDate"],
        message: "تاريخ الجلسة القادمة يجب أن يكون في المستقبل",
      });
    }
  }),
});

// ── LIST QUERY ────────────────────────────────────────────────────────────────

export const sessionQuerySchema = z.object({
  query: z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    case: objectId.optional(),
    court: objectId.optional(),
    status: z.nativeEnum(SessionStatus).optional(),
    /**
     * from / to — hearingDate range filter (inclusive).
     * Useful for agenda views and date-range reporting.
     * The service applies a $gte/$lte filter on hearingDate.
     */
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
    attendedBy: objectId.optional(),
  }),
});

// ── CALENDAR QUERIES ──────────────────────────────────────────────────────────
//
// Both calendar endpoints are NOT paginated — they return all sessions for
// the bounded time period (1 day or 7 days). The service computes the actual
// start/end boundaries in Cairo timezone from the single input `date`.

export const calendarDailySchema = z.object({
  query: z.object({
    /**
     * Any ISO datetime or date string on the target day.
     * The service normalises this to the full day in Africa/Cairo timezone.
     * Example: "2025-03-10" or "2025-03-10T08:00:00.000Z"
     */
    date: z.coerce.date({
      error: () => "التاريخ مطلوب. مثال: 2025-03-10",
    }),
  }),
});

export const calendarWeeklySchema = z.object({
  query: z.object({
    /**
     * Any ISO datetime or date string on any day within the target week.
     * The service normalises this to the full Sun–Sat week in Africa/Cairo timezone.
     * Egyptian work week is Sun–Thu; the calendar shows the full Sun–Sat range.
     * TD-27: Week definition (Sun–Sat) can be changed in session.service.ts
     *        getWeekBoundariesUTC() without touching this schema.
     */
    date: z.coerce.date({
      error: () => "التاريخ مطلوب. مثال: 2025-03-10",
    }),
  }),
});

// ── PARAM-ONLY SCHEMA ─────────────────────────────────────────────────────────

export const sessionIdParamSchema = z.object({
  params: z.object({ id: objectId }),
});

// ── Inferred types ────────────────────────────────────────────────────────────

export type CreateSessionDto = z.infer<typeof createSessionSchema>["body"];
export type UpdateSessionDto = z.infer<typeof updateSessionSchema>["body"];
export type RecordOutcomeDto = z.infer<typeof recordOutcomeSchema>["body"];
export type SessionQueryDto = z.infer<typeof sessionQuerySchema>["query"];
export type CalendarDailyDto = z.infer<typeof calendarDailySchema>["query"];
export type CalendarWeeklyDto = z.infer<typeof calendarWeeklySchema>["query"];
