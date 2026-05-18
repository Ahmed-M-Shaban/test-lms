/**
 * powerOfAttorney.model.ts
 *
 * Tenant-scoped collection. Represents a legal توكيل (power of attorney)
 * issued to a specific client.
 *
 * Deviations from 1_Architecture_and_Stack.md (Deliverable A §2.3):
 *   - `documentPublicId` added (§4.19) — architecture doc only stores `documentUrl`.
 *     Cloudinary deletions/replacements require the public_id; URL-parsing is
 *     brittle and forbidden. This field is mandatory whenever documentUrl is set.
 *   - `isDeleted` / `deletedAt` added (§4.21) — aligns with Sprint 2 soft-delete pattern.
 */

import { Schema, model } from "mongoose";
import type { Document, Types } from "mongoose";
import { PoaType } from "@/enums/poa-type.enum.js";
import { StorageProvider } from "@/enums/index.js";

export interface IPowerOfAttorney extends Document {
  tenant: Types.ObjectId;
  client: Types.ObjectId;
  poaNumber: string;
  poaYear: number;
  notaryOffice: string;
  notaryOfficeCity: string;
  governorate: Types.ObjectId;
  poaType: PoaType;
  issueDate: Date;
  expiryDate: Date | null;
  scopeDescription: string;
  storageKey: string | null; // Stable object key — e.g. `poa-documents/tenantId-poaNumber-year`
  storageProvider: StorageProvider | null; // Which backend holds this file. Null when no document has been uploaded yet.
  storageExt: string | null; // File extension (e.g. 'pdf') — for convenience, since Cloudinary doesn't store it as metadata
  isActive: boolean;
  createdBy: Types.ObjectId;
  isDeleted: boolean;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const PowerOfAttorneySchema = new Schema<IPowerOfAttorney>(
  // ARCHITECTURE RULE: every tenant-scoped model requires this field + index
  {
    tenant: {
      type: Schema.Types.ObjectId,
      ref: "Tenant",
      required: true,
      index: true,
    },
    client: { type: Schema.Types.ObjectId, ref: "Client", required: true },
    poaNumber: { type: String, required: true, trim: true },
    poaYear: { type: Number, required: true },
    notaryOffice: { type: String, required: true, trim: true },
    notaryOfficeCity: { type: String, trim: true },
    governorate: { type: Schema.Types.ObjectId, ref: "Governorate" },
    poaType: {
      type: String,
      enum: Object.values(PoaType),
      required: true,
    },
    issueDate: { type: Date, required: true },
    expiryDate: { type: Date, default: null },
    scopeDescription: { type: String },
    // ── Storage fields ────────────────────────────────────────────────────
    storageKey: { type: String, default: null },
    storageProvider: {
      type: String,
      enum: Object.values(StorageProvider),
      default: null,
    },
    storageExt: { type: String, default: null },
    // ─────────────────────────────────────────────────────────────────────
    isActive: { type: Boolean, default: true },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    isDeleted: { type: Boolean, default: false },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

/**
 * Soft-delete hook — scoped to literal 'find' ONLY (§4.12 / §4.18 / §4.21).
 * Same scoping rationale as Client and User models.
 */
PowerOfAttorneySchema.pre("find", function () {
  const conditions = this.getQuery();
  if (conditions["isDeleted"] === undefined) {
    this.where({ isDeleted: false });
  }
});

// ── Indexes ───────────────────────────────────────────────────────────────────

// CRITICAL: POA Number + Year must be unique per tenant, not globally.
// A Mongoose duplicate key error (code 11000) on this index is caught in
// PoaService and rethrown as AppError with ErrorCode.POA_DUPLICATE.
PowerOfAttorneySchema.index(
  { tenant: 1, poaNumber: 1, poaYear: 1 },
  { unique: true },
);

PowerOfAttorneySchema.index({ tenant: 1, client: 1 });
PowerOfAttorneySchema.index({ tenant: 1, isDeleted: 1 });
// Supports migration script: find all documents on a specific provider
PowerOfAttorneySchema.index({ storageProvider: 1, isDeleted: 1 });

export const PowerOfAttorney = model<IPowerOfAttorney>(
  "PowerOfAttorney",
  PowerOfAttorneySchema,
);
