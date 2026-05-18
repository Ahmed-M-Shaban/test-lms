/**
 * client.model.ts
 *
 * Tenant-scoped collection. Every document carries `tenant: ObjectId`
 * with `index: true` and all queries go through getTenantFilter(req).
 *
 * Deviations from 1_Architecture_and_Stack.md (Deliverable A §2.2):
 *   - `isDeleted` / `deletedAt` added — aligns with soft-delete pattern from Sprint 2 (§4.12).
 *     Architecture handoff document is superseded per decision §4.21.
 *   - `nationalId` unique index is sparse (TD-16) — documents without a nationalId
 *     (e.g. company clients) are excluded from the uniqueness check.
 */

import { Schema, model } from "mongoose";
import type { Document, Types } from "mongoose";
import { ClientType } from "@/enums/client-type.enum.js";

export interface IClient extends Document {
  tenant: Types.ObjectId;
  fullNameAr: string;
  fullNameEn: string;
  clientType: ClientType;
  nationalId: string;
  phone: string;
  phone2: string;
  email: string;
  address: string;
  governorate: Types.ObjectId;
  // Company-specific
  companyName: string;
  taxId: string;
  // Assignment
  assignedLawyer: Types.ObjectId;
  createdBy: Types.ObjectId;
  notes: string;
  isActive: boolean;
  // Soft-delete (Sprint 3 addition — not in original architecture doc)
  isDeleted: boolean;
  deletedAt: Date | null;

  createdAt: Date;
  updatedAt: Date;
}

const ClientSchema = new Schema<IClient>(
  {
    // ARCHITECTURE RULE: every tenant-scoped model requires this field + index
    tenant: {
      type: Schema.Types.ObjectId,
      ref: "Tenant",
      required: true,
      index: true,
    },
    fullNameAr: { type: String, required: true, trim: true },
    fullNameEn: { type: String, trim: true },
    clientType: {
      type: String,
      enum: Object.values(ClientType),
      default: ClientType.INDIVIDUAL,
    },
    nationalId: { type: String, trim: true },
    phone: { type: String, required: true },
    phone2: { type: String },
    email: { type: String, lowercase: true, trim: true },
    address: { type: String, trim: true },
    governorate: { type: Schema.Types.ObjectId, ref: "Governorate" },
    // Company-specific fields
    companyName: { type: String, trim: true },
    taxId: { type: String, trim: true },
    // Assignment
    assignedLawyer: { type: Schema.Types.ObjectId, ref: "User" },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    notes: { type: String },
    isActive: { type: Boolean, default: true },
    // Soft-delete
    isDeleted: { type: Boolean, default: false },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

/**
 * Soft-delete hook — scoped to literal 'find' ONLY (§4.12 / §4.18).
 *
 * INTENTIONAL SCOPING:
 *   - Model.find()      → filtered  (list endpoints hide deleted clients)
 *   - Model.findById()  → NOT filtered (bypasses hook)
 *   - Model.findOne()   → NOT filtered (bypasses hook)
 *
 * Service methods that use findOne() must add `isDeleted: false` explicitly
 * when they want to exclude deleted records (e.g. updateClient, deleteClient).
 * Service methods that intentionally need deleted records (getClientById for audit)
 * use findOne() without the isDeleted filter — this is correct by design.
 */
ClientSchema.pre("find", function () {
  const conditions = this.getQuery();
  if (conditions["isDeleted"] === undefined) {
    this.where({ isDeleted: false });
  }
});

// ── Indexes ───────────────────────────────────────────────────────────────────

// TD-16 fix: sparse unique index allows multiple documents with no nationalId
// (company clients) while still preventing duplicate IDs within a tenant.
ClientSchema.index(
  { tenant: 1, nationalId: 1 },
  { unique: true, sparse: true },
);

ClientSchema.index({ tenant: 1, assignedLawyer: 1 });
ClientSchema.index({ tenant: 1, isDeleted: 1 });

// Full-text search across both name fields.
// TD-17: $text does not support partial-word (infix) matching — evaluate
// Atlas Search before Sprint 10 if Arabic partial-word search is required.
ClientSchema.index({ tenant: 1, fullNameAr: "text", fullNameEn: "text" });

export const Client = model<IClient>("Client", ClientSchema);
