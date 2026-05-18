import { Schema, model } from "mongoose";
import type { Document, Types } from "mongoose";
import { CaseStatus } from "../enums/case-status.enum.js";
import { LitigationDegree } from "../enums/litigation-degree.enum.js";
import { StorageProvider } from "../enums/storage-provider.enum.js";

// ── Sub-document interface ────────────────────────────────────────────────────

export interface ICaseDocument extends Document {
  // _id is true (default) — required to find and delete sub-documents by _id
  name: string;
  storageKey: string | null;
  storageExt: string | null; // File extension (e.g. 'pdf') — for convenience, since Cloudinary doesn't store it as metadata
  storageProvider: StorageProvider | null;
  uploadedBy: Types.ObjectId;
  uploadedAt: Date;
}

// ── Main document interface ───────────────────────────────────────────────────

export interface ICase extends Document {
  tenant: Types.ObjectId;

  // File numbers
  internalFileNumber: string; // auto-generated {YYYY}-{NNNN}, IMMUTABLE after creation
  courtCaseNumber: string;
  caseYear: number;

  // Classification
  litigationDegree: LitigationDegree;
  court: Types.ObjectId;
  department: Types.ObjectId | null;
  caseSubject: string;
  caseType: string; // free text: مدني / جنائي / تجاري / أحوال شخصية / etc.
  status: CaseStatus;

  // Parties
  client: Types.ObjectId;
  poa: Types.ObjectId | null;

  // Opponent
  opponentName: string;
  opponentLawyer: string;
  opponentAddress: string;

  // Staff
  responsibleLawyer: Types.ObjectId;
  assignedLawyers: Types.ObjectId[];

  // Dates
  filingDate: Date | null;
  closedAt: Date | null;

  /**
   * nextHearingDate — Sprint 5 addition.
   *
   * Denormalized cache of the next scheduled court session date.
   * Written exclusively by SessionService.recordOutcome() — never by CaseService
   * directly, never by controllers.
   *
   * Source of truth: the most recent Session document with status 'scheduled'
   * and a future hearingDate. This field is kept in sync automatically by the
   * session outcome recording flow, which runs inside a Mongoose transaction.
   *
   * Why denormalize: the dashboard and mobile list views need "next court date"
   * for many cases simultaneously. A $lookup aggregation on every list request
   * would be expensive. A single indexed Date field makes this a trivial query.
   */
  nextHearingDate: Date | null;

  // Financials — denormalized summary, updated by Payment hooks in Sprint 7.
  // Do NOT attempt to maintain these fields manually in Sprint 4.
  totalFees: number;
  totalPaid: number;
  totalExpenses: number;

  // Content
  description: string;
  notes: string;
  documents: ICaseDocument[];
  createdBy: Types.ObjectId;

  // Soft-delete
  isDeleted: boolean;
  deletedAt: Date | null;

  createdAt: Date;
  updatedAt: Date;
}

// ── CaseDocument sub-schema ───────────────────────────────────────────────────

const CaseDocumentSchema = new Schema<ICaseDocument>(
  {
    name: { type: String, required: true, trim: true },
    // Storage fields — same pattern as PowerOfAttorney.model.ts (Sprint 3)
    storageKey: { type: String, default: null },
    storageProvider: {
      type: String,
      enum: Object.values(StorageProvider),
      default: null,
    },
    storageExt: { type: String, default: null },
    uploadedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    uploadedAt: { type: Date, default: Date.now },
  },
  // _id: true (default) — keep sub-document IDs so documents can be targeted
  // individually in $pull queries and DELETE /cases/:id/documents/:documentId
);

// ── Main schema ───────────────────────────────────────────────────────────────

const CaseSchema = new Schema<ICase>(
  {
    // ARCHITECTURE RULE: every tenant-scoped model requires this field + index
    tenant: {
      type: Schema.Types.ObjectId,
      ref: "Tenant",
      required: true,
      index: true,
    },

    // File numbers
    internalFileNumber: {
      type: String,
      required: true,
      trim: true,
      // Immutability is enforced at the service layer, not here.
      // CaseService.updateCase strips this field from all update DTOs before applying.
    },
    courtCaseNumber: { type: String, trim: true },
    caseYear: { type: Number },

    // Classification
    litigationDegree: {
      type: String,
      enum: Object.values(LitigationDegree),
      required: true,
    },
    court: { type: Schema.Types.ObjectId, ref: "Court", required: true },
    department: {
      type: Schema.Types.ObjectId,
      ref: "Department",
      default: null,
    },
    caseSubject: { type: String, required: true, trim: true },
    caseType: { type: String, trim: true },
    status: {
      type: String,
      enum: Object.values(CaseStatus),
      default: CaseStatus.ACTIVE,
    },

    // Parties
    client: { type: Schema.Types.ObjectId, ref: "Client", required: true },
    poa: {
      type: Schema.Types.ObjectId,
      ref: "PowerOfAttorney",
      default: null,
    },

    // Opponent
    opponentName: { type: String, trim: true },
    opponentLawyer: { type: String, trim: true },
    opponentAddress: { type: String, trim: true },

    // Staff
    responsibleLawyer: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    assignedLawyers: [{ type: Schema.Types.ObjectId, ref: "User" }],

    // Dates
    filingDate: { type: Date, default: null },
    closedAt: { type: Date, default: null },

    // Sprint 5: Denormalized next court session date.
    // Written only by SessionService — never updated by CaseService directly.
    nextHearingDate: { type: Date, default: null },

    // Financials (TD-22: these remain 0 until Sprint 7 Payment hooks are built)
    totalFees: { type: Number, default: 0 },
    totalPaid: { type: Number, default: 0 },
    totalExpenses: { type: Number, default: 0 },

    // Content
    description: { type: String },
    notes: { type: String },
    documents: { type: [CaseDocumentSchema], default: [] },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },

    // Soft-delete
    isDeleted: { type: Boolean, default: false },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

// ── Soft-delete hook ──────────────────────────────────────────────────────────
CaseSchema.pre("find", function () {
  const conditions = this.getQuery();
  if (conditions["isDeleted"] === undefined) {
    this.where({ isDeleted: false });
  }
});

// ── Indexes ───────────────────────────────────────────────────────────────────

// CRITICAL: internalFileNumber is unique per tenant, not globally.
// Two different tenants can both have "2025-0001". The service generates the
// number inside a transaction, but this index is the final safety net.
CaseSchema.index({ tenant: 1, internalFileNumber: 1 }, { unique: true });

CaseSchema.index({ tenant: 1, client: 1 });
CaseSchema.index({ tenant: 1, status: 1 });
CaseSchema.index({ tenant: 1, responsibleLawyer: 1 });
CaseSchema.index({ tenant: 1, court: 1 });
CaseSchema.index({ tenant: 1, litigationDegree: 1 });
CaseSchema.index({ tenant: 1, isDeleted: 1 });
// Sprint 5: nextHearingDate is queried on the dashboard — index it
CaseSchema.index({ tenant: 1, nextHearingDate: 1 });

export const Case = model<ICase>("Case", CaseSchema);
