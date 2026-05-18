/**
 * tenant.model.ts
 *
 * Global collection — no `tenant` field (this IS the tenant).
 * One document per law firm.
 *
 * Source of truth: 1_Architecture_and_Stack.md § 1.5
 *
 * Sprint 1 additions (beyond arch doc):
 *   - `adminUserId`      — ref back to the FirmAdmin User created atomically
 *   - `isDeleted`        — soft-delete flag
 *   - `deletedAt`        — timestamp of soft delete
 *   - `subscriptionEnd`  — alias for subscriptionEndsAt (arch doc uses subscriptionEnd)
 *
 * Pre-save hook:
 *   - `pre('find')` (NOT `/^find/`) — excludes soft-deleted records from list
 *     queries ONLY. `findById` is intentionally NOT filtered so Super Admin
 *     can inspect deleted tenants.
 */

import { Schema, model } from "mongoose";
import type { Document, Types } from "mongoose";
import { SubscriptionStatus, Language } from "@/enums/index.js";

export interface ITenant extends Document {
  // Identity
  firmName: string;
  firmNameAr: string;
  slug: string; // unique, URL-safe identifier, e.g. "cairo-legal-associates"

  // Admin contact (denormalised for quick access — source of truth is User doc)
  adminEmail: string;
  adminName: string;
  adminUserId: Types.ObjectId; // ref: User (FirmAdmin created atomically)

  // Contact
  phone: string;
  address: string;
  governorate: Types.ObjectId; // ref: Governorate

  // Branding
  logoUrl: string; // Cloudinary URL

  // Subscription
  subscriptionPlan: Types.ObjectId; // ref: SubscriptionPlan
  subscriptionStatus: SubscriptionStatus;
  subscriptionStart: Date | null;
  subscriptionEnd: Date | null;
  trialEndsAt: Date;

  // Payment
  paymobCustomerId: string | null;

  // Soft-delete
  isActive: boolean;
  isDeleted: boolean;
  deletedAt: Date | null;

  // Tenant settings
  settings: {
    language: Language;
    timezone: string;
    currency: string;
    whatsappEnabled: boolean;
    paymobEnabled: boolean;
  };

  createdAt: Date;
  updatedAt: Date;
}

const TenantSchema = new Schema<ITenant>(
  {
    firmName: {
      type: String,
      required: true,
      trim: true,
    },
    firmNameAr: {
      type: String,
      required: true,
      trim: true,
    },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    adminEmail: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    adminName: {
      type: String,
      required: true,
      trim: true,
    },
    adminUserId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    phone: {
      type: String,
      required: true,
    },
    address: {
      type: String,
      trim: true,
    },
    governorate: {
      type: Schema.Types.ObjectId,
      ref: "Governorate",
    },
    logoUrl: {
      type: String,
    },
    subscriptionPlan: {
      type: Schema.Types.ObjectId,
      ref: "SubscriptionPlan",
      required: true,
    },
    subscriptionStatus: {
      type: String,
      enum: Object.values(SubscriptionStatus),
      default: SubscriptionStatus.TRIAL,
    },
    subscriptionStart: {
      type: Date,
      default: null,
    },
    subscriptionEnd: {
      type: Date,
      default: null,
    },
    trialEndsAt: {
      type: Date,
      required: true,
    },
    paymobCustomerId: {
      type: String,
      default: null,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    isDeleted: {
      type: Boolean,
      default: false,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
    settings: {
      language: {
        type: String,
        enum: Object.values(Language),
        default: Language.AR,
      },
      timezone: {
        type: String,
        default: "Africa/Cairo",
      },
      currency: {
        type: String,
        default: "EGP",
      },
      whatsappEnabled: {
        type: Boolean,
        default: false,
      },
      paymobEnabled: {
        type: Boolean,
        default: false,
      },
    },
  },
  { timestamps: true },
);

/**
 * Soft-delete filter — applied to `find` (list queries) ONLY.
 *
 * INTENTIONALLY scoped to 'find', NOT /^find/:
 *   - `Model.find()` → filtered (hides deleted from lists)
 *   - `Model.findById()` → NOT filtered (Super Admin can inspect deleted tenants)
 *   - `Model.findOne()` → NOT filtered (auth + slug lookups must work on all records)
 *
 * If you need the Super Admin list to include deleted tenants for auditing,
 * pass `{ isDeleted: { $in: [true, false] } }` explicitly to bypass this hook.
 */
TenantSchema.pre("find", function () {
  // Only add the filter if the caller hasn't already set isDeleted explicitly
  const conditions = this.getQuery();
  if (conditions.isDeleted === undefined) {
    this.where({ isDeleted: false });
  }
});

export const Tenant = model<ITenant>("Tenant", TenantSchema);
