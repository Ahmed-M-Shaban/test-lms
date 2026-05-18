/**
 * payment.model.ts
 *
 * Tenant-scoped collection. Represents a financial event on a Case —
 * a fee charged, a payment received from a client, an expense, or a refund.
 *
 * Sprint 7 deviations from original architecture handoff (Deliverable A §2.7):
 *   - `receiptUrl: string` → replaced by three-field storage pattern (§4.19):
 *     `receiptStorageKey`, `receiptStorageExt`, `receiptStorageProvider`
 *   - `invoiceNumber` is auto-generated (INV-{YYYY}-{NNNN}) per tenant per year.
 *     It is NOT accepted from the request body.
 *   - Paymob fields (`paymobOrderId`, `paymobTransactionId`, `paymobStatus`) are
 *     scaffold-only in Sprint 7 — always null. Sprint 8's webhook handler will
 *     populate them via a dedicated internal method (§4.42).
 *   - `isDeleted` / `deletedAt` added per §4.21 soft-delete standard.
 *
 * Soft-delete hook: scoped to literal 'find' ONLY — NOT /^find/ (§4.12).
 *   - Model.find()      → filtered (list queries hide deleted payments)
 *   - Model.findById()  → NOT filtered (audit access)
 *   - Model.findOne()   → NOT filtered (targeted service lookups)
 */

import { Schema, model } from "mongoose";
import type { Document, Types } from "mongoose";
import { PaymentType } from "@/enums/payment-type.enum.js";
import { PaymentMethod } from "@/enums/payment-method.enum.js";
import { StorageProvider } from "@/enums/storage-provider.enum.js";
import { PaymobStatus } from "@/enums/index.js";

export interface IPayment extends Document {
  tenant: Types.ObjectId;
  case: Types.ObjectId;
  client: Types.ObjectId;

  type: PaymentType;
  amount: number;
  currency: string;
  description: string;

  paymentMethod: PaymentMethod;
  paymentDate: Date;

  // Auto-generated in PaymentService — never accepted from body
  invoiceNumber: string;

  // Receipt file — three-field storage pattern
  receiptStorageKey: string | null;
  receiptStorageExt: string | null;
  receiptStorageProvider: StorageProvider | null;

  // Paymob — scaffold only for Sprint 7; populated by Sprint 8 webhook
  paymobOrderId: string | null;
  paymobTransactionId: string | null;
  paymobStatus: PaymobStatus | null;

  // Audit — always set from req.user._id, never from body
  recordedBy: Types.ObjectId;

  // Soft-delete
  isActive: boolean;
  isDeleted: boolean;
  deletedAt: Date | null;

  createdAt: Date;
  updatedAt: Date;
}

const PaymentSchema = new Schema<IPayment>(
  {
    // ARCHITECTURE RULE: every tenant-scoped model requires this field + index
    tenant: {
      type: Schema.Types.ObjectId,
      ref: "Tenant",
      required: true,
      index: true,
    },
    case: {
      type: Schema.Types.ObjectId,
      ref: "Case",
      required: true,
    },
    client: {
      type: Schema.Types.ObjectId,
      ref: "Client",
      required: true,
    },

    type: {
      type: String,
      enum: Object.values(PaymentType),
      required: true,
    },
    amount: {
      type: Number,
      required: true,
      min: 0,
    },
    currency: {
      type: String,
      default: "EGP",
    },
    description: {
      type: String,
      required: true,
      trim: true,
    },

    paymentMethod: {
      type: String,
      enum: Object.values(PaymentMethod),
      required: true,
    },
    paymentDate: {
      type: Date,
      required: true,
      default: Date.now,
    },

    // Auto-generated — required after creation, but set by the service layer
    invoiceNumber: {
      type: String,
      required: true,
      trim: true,
    },

    // ── Three-field receipt storage pattern (§4.19) ───────────────────────
    receiptStorageKey: {
      type: String,
      default: null,
    },
    receiptStorageExt: {
      type: String,
      default: null,
    },
    receiptStorageProvider: {
      type: String,
      enum: [...Object.values(StorageProvider), null],
      default: null,
    },

    // ── Paymob scaffold (§4.42) — Sprint 8 populates these ───────────────
    paymobOrderId: { type: String, default: null },
    paymobTransactionId: { type: String, default: null },
    paymobStatus: {
      type: String,
      enum: [...Object.values(PaymobStatus), null],
      default: null,
    },

    // Audit — set from req.user._id, never from body (§4.33)
    recordedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    // Soft-delete (§4.21)
    isActive: { type: Boolean, default: true },
    isDeleted: { type: Boolean, default: false },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

// ── Soft-delete hook — literal 'find' only (§4.12) ────────────────────────────
PaymentSchema.pre("find", function () {
  const conditions = this.getQuery();
  if (conditions["isDeleted"] === undefined) {
    this.where({ isDeleted: false });
  }
});

// ── Indexes ───────────────────────────────────────────────────────────────────

// Primary case-scoped query — most payment lookups are per case
PaymentSchema.index({ tenant: 1, case: 1 });

// Client-scoped — future GET /clients/:clientId/payments endpoint
PaymentSchema.index({ tenant: 1, client: 1 });

// Type + date — most common reporting filter combination
PaymentSchema.index({ tenant: 1, type: 1, paymentDate: -1 });

// Date-range reports with no type filter
PaymentSchema.index({ tenant: 1, paymentDate: -1 });

// Invoice uniqueness — INV-{YYYY}-{NNNN} must be unique per tenant
PaymentSchema.index({ tenant: 1, invoiceNumber: 1 }, { unique: true });

// Soft-delete sweep
PaymentSchema.index({ tenant: 1, isDeleted: 1 });

export const Payment = model<IPayment>("Payment", PaymentSchema);
