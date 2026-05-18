import { Schema, model } from "mongoose";
import type { Document, Types } from "mongoose";
import { SessionStatus } from "../enums/session-status.enum.js";

// ── Main document interface ───────────────────────────────────────────────────

export interface ISession extends Document {
  tenant: Types.ObjectId;

  // Relationship — immutable after creation (same pattern as Case.client)
  case: Types.ObjectId;

  // Hearing logistics
  hearingDate: Date;
  court: Types.ObjectId;
  department: Types.ObjectId | null;
  courtRoom: string;

  // Status & outcome
  status: SessionStatus;

  /**
   * outcome — ما تم في الجلسة
   * Required when transitioning to 'attended' or 'adjourned'.
   * Enforced by the Zod recordOutcomeSchema superRefine and by SessionService.
   */
  outcome: string;

  /**
   * nextHearingDate — set when outcome is 'adjourned' or 'postponed'.
   * When set, SessionService propagates this value to Case.nextHearingDate
   * within the same Mongoose transaction.
   */
  nextHearingDate: Date | null;

  adjournmentReason: string;

  /**
   * attendedBy — the User who physically attended the session.
   * Set automatically to req.user._id when transitioning to 'attended',
   * but overridable via the recordOutcome DTO (e.g. if a colleague attended).
   */
  attendedBy: Types.ObjectId | null;

  /**
   * reminderSentAt — populated by the WhatsApp integration (Sprint 8).
   * TD-26: Field and index are in place; the actual notification logic
   * is deferred to Sprint 8. The Sprint 8 job queries:
   *   { hearingDate: within next 24h, reminderSentAt: null, isDeleted: false }
   */
  reminderSentAt: Date | null;

  notes: string;
  createdBy: Types.ObjectId;

  // Soft-delete (§4.21 — mandatory on all tenant-scoped models)
  isDeleted: boolean;
  deletedAt: Date | null;

  createdAt: Date;
  updatedAt: Date;
}

// ── Main schema ───────────────────────────────────────────────────────────────

const SessionSchema = new Schema<ISession>(
  {
    // ARCHITECTURE RULE: every tenant-scoped model requires this field + index
    tenant: {
      type: Schema.Types.ObjectId,
      ref: "Tenant",
      required: true,
      index: true,
    },

    // case is immutable after creation — enforced at service layer (not schema layer,
    // same pattern as Case.client and POA.client per §4.22 / project memory §1).
    case: {
      type: Schema.Types.ObjectId,
      ref: "Case",
      required: true,
    },

    // Hearing logistics
    hearingDate: { type: Date, required: true },
    court: { type: Schema.Types.ObjectId, ref: "Court", required: true },
    department: {
      type: Schema.Types.ObjectId,
      ref: "Department",
      default: null,
    },
    courtRoom: { type: String, trim: true },

    // Status — enforced by state machine in SessionService, not here
    status: {
      type: String,
      enum: Object.values(SessionStatus),
      default: SessionStatus.SCHEDULED,
    },

    // Outcome fields
    outcome: { type: String, default: "" },
    nextHearingDate: { type: Date, default: null },
    adjournmentReason: { type: String, default: "" },
    attendedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    // TD-26: Populated by WhatsApp integration in Sprint 8
    reminderSentAt: { type: Date, default: null },

    notes: { type: String, default: "" },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    // Soft-delete
    isDeleted: { type: Boolean, default: false },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

// ── Soft-delete hook ──────────────────────────────────────────────────────────
//
// INTENTIONAL SCOPING: literal 'find', NOT /^find/ (§4.12 architecture rule).
//
//   Model.find()      → filtered  (list / calendar queries hide deleted sessions)
//   Model.findById()  → NOT filtered (audit access bypasses hook)
//   Model.findOne()   → NOT filtered (service-layer targeted lookups)
//
// Service methods that use findOne() and need to exclude deleted records must
// add `isDeleted: false` to their own query filter explicitly.

SessionSchema.pre("find", function () {
  const conditions = this.getQuery();
  if (conditions["isDeleted"] === undefined) {
    this.where({ isDeleted: false });
  }
});

// ── Indexes ───────────────────────────────────────────────────────────────────

// Primary compound index — sessions are almost always queried in the context of a case
SessionSchema.index({ tenant: 1, case: 1 });

// Calendar date queries — the most frequent read pattern (daily/weekly agenda)
SessionSchema.index({ tenant: 1, hearingDate: 1 });

// Dashboard upcoming sessions — status + date filters together
SessionSchema.index({ tenant: 1, status: 1, hearingDate: 1 });

// Court-specific agenda (e.g. filter by court on a given day)
SessionSchema.index({ tenant: 1, court: 1, hearingDate: 1 });

// TD-26: WhatsApp reminder job queries — sessions needing reminders
SessionSchema.index({
  tenant: 1,
  reminderSentAt: 1,
  hearingDate: 1,
  isDeleted: 1,
});

// Soft-delete sweep support
SessionSchema.index({ tenant: 1, isDeleted: 1 });

export const Session = model<ISession>("Session", SessionSchema);
