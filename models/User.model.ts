import { Schema, model } from "mongoose";
import type { Document, Types } from "mongoose";
import { UserRole } from "@/enums/index.js";

// ─── Interfaces ───────────────────────────────────────────────────────────────

interface IRefreshToken {
  token: string; // stored hashed (SHA-256)
  userAgent: string;
  ip: string;
  expiresAt: Date;
}

export interface IUser extends Document {
  tenant: Types.ObjectId;

  firstName: string;
  lastName: string;
  email: string;
  password: string;
  phone: string;

  role: UserRole;
  permissions: string[]; // granular RBAC strings e.g. 'cases:read' — used from Sprint 2

  avatarUrl: string;
  isActive: boolean;

  // ── Soft delete ──────────────────────────────────────────────────────────
  isDeleted: boolean;
  deletedAt: Date | null;

  // ── Email verification ───────────────────────────────────────────────────
  isEmailVerified: boolean;
  emailVerificationToken: string | null;
  emailVerificationExpires: Date | null;

  // ── Password reset ───────────────────────────────────────────────────────
  passwordResetToken: string | null;
  passwordResetExpires: Date | null;

  // ── Two-Factor Auth (TOTP via otplib) ────────────────────────────────────
  twoFactorEnabled: boolean;
  twoFactorSecret: string | null; // AES-encrypted
  twoFactorBackupCodes: string[]; // stored hashed; shown to user once only

  // ── Invite flow ──────────────────────────────────────────────────────────
  inviteToken: string | null; // stored hashed
  inviteTokenExpires: Date | null;
  isInviteAccepted: boolean;

  // ── Sessions ─────────────────────────────────────────────────────────────
  refreshTokens: IRefreshToken[]; // rotated on every use; reuse = full revoke

  lastLoginAt: Date | null;
}

// ─── Sub-schema ───────────────────────────────────────────────────────────────

const RefreshTokenSchema = new Schema<IRefreshToken>(
  {
    token: { type: String, required: true },
    userAgent: { type: String },
    ip: { type: String },
    expiresAt: { type: Date, required: true },
  },
  { _id: false },
);

// ─── Main schema ──────────────────────────────────────────────────────────────

const UserSchema = new Schema<IUser>(
  {
    // ARCHITECTURE RULE: every tenant-scoped model requires this field + index
    tenant: {
      type: Schema.Types.ObjectId,
      ref: "Tenant",
      required: true,
      index: true,
    },

    firstName: { type: String, required: true, trim: true },
    lastName: { type: String, required: true, trim: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    password: { type: String, required: true, select: false },
    phone: { type: String, trim: true },

    role: {
      type: String,
      enum: Object.values(UserRole),
      required: true,
    },
    permissions: { type: [String], default: [] },

    avatarUrl: { type: String, default: "" },
    isActive: { type: Boolean, default: true },

    // ── Soft delete ────────────────────────────────────────────────────────
    isDeleted: { type: Boolean, default: false },
    deletedAt: { type: Date, default: null },

    // ── Email verification ─────────────────────────────────────────────────
    isEmailVerified: { type: Boolean, default: false },
    emailVerificationToken: { type: String, select: false, default: null },
    emailVerificationExpires: { type: Date, select: false, default: null },

    // ── Password reset ─────────────────────────────────────────────────────
    passwordResetToken: { type: String, select: false, default: null },
    passwordResetExpires: { type: Date, select: false, default: null },

    // ── 2FA ────────────────────────────────────────────────────────────────
    twoFactorEnabled: { type: Boolean, default: false },
    twoFactorSecret: { type: String, select: false, default: null },
    twoFactorBackupCodes: { type: [String], select: false, default: [] },

    // ── Invite flow ────────────────────────────────────────────────────────
    inviteToken: { type: String, select: false, default: null },
    inviteTokenExpires: { type: Date, select: false, default: null },
    isInviteAccepted: { type: Boolean, default: false },

    // ── Sessions ───────────────────────────────────────────────────────────
    refreshTokens: {
      type: [RefreshTokenSchema],
      select: false,
      default: [],
    },

    lastLoginAt: { type: Date, default: null },
  },
  { timestamps: true },
);

// ─── Indexes ──────────────────────────────────────────────────────────────────

// CRITICAL: email is unique per tenant, NOT globally.
// The same person may hold accounts in two separate firms.
UserSchema.index({ tenant: 1, email: 1 }, { unique: true });
UserSchema.index({ tenant: 1, role: 1 });
UserSchema.index({ tenant: 1, isDeleted: 1 }); // Sprint 2: supports soft-delete list queries

/**
 * Scoped to 'find' ONLY — intentionally NOT /^find/.
 *
 * This mirrors the exact same decision made in Tenant.model.ts (Sprint 1):
 *   - Model.find()      → filtered  (hides deleted users from list queries)
 *   - Model.findById()  → NOT filtered (FirmAdmin can audit deleted users by ID)
 *   - Model.findOne()   → NOT filtered (auth + invite token lookups must work on all records)
 *
 * Any service method that needs to exclude deleted users in a findOne() must
 * add `isDeleted: false` to its own query filter explicitly.
 */
UserSchema.pre("find", function () {
  const conditions = this.getQuery();
  if (conditions["isDeleted"] === undefined) {
    this.where({ isDeleted: false });
  }
});

export const User = model<IUser>("User", UserSchema);
