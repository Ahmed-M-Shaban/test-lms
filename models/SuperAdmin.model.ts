import { Schema, model } from "mongoose";
import type { Document } from "mongoose";

// ─── Interfaces ───────────────────────────────────────────────────────────────

interface IRefreshToken {
  token: string; // stored hashed (SHA-256)
  userAgent: string;
  ip: string;
  expiresAt: Date;
}

export interface ISuperAdmin extends Document {
  email: string;
  password: string;
  name: string;

  twoFactorEnabled: boolean;
  twoFactorSecret: string | null; // AES-encrypted TOTP secret

  refreshTokens: IRefreshToken[]; // rotated on every use; reuse = full revoke

  lastLoginAt: Date | null;
}

// ─── Sub-schema ───────────────────────────────────────────────────────────────

const RefreshTokenSchema = new Schema<IRefreshToken>(
  {
    token: { type: String, required: true }, // SHA-256 hash of the raw token
    userAgent: { type: String },
    ip: { type: String },
    expiresAt: { type: Date, required: true },
  },
  { _id: false },
);

// ─── Main schema ──────────────────────────────────────────────────────────────

/**
 * SuperAdmin is NEVER tenant-scoped. It lives in the `superadmins` collection,
 * completely isolated from the `users` collection. This ensures no tenant query
 * can ever accidentally touch Super Admin records.
 *
 * The JWT payload for a Super Admin carries `tenantId: null` and `role: 'super_admin'`.
 */
const SuperAdminSchema = new Schema<ISuperAdmin>(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    password: { type: String, required: true, select: false },
    name: { type: String, required: true, trim: true },

    twoFactorEnabled: { type: Boolean, default: false },
    twoFactorSecret: { type: String, select: false, default: null },

    refreshTokens: {
      type: [RefreshTokenSchema],
      select: false,
      default: [],
    },

    lastLoginAt: { type: Date, default: null },
  },
  { timestamps: true },
);

export const SuperAdmin = model<ISuperAdmin>("SuperAdmin", SuperAdminSchema);
