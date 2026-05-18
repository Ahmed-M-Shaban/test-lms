/**
 * governorate.model.ts
 *
 * Global collection — no `tenant` field.
 * Seeded once by Super Admin. Read-only for all tenant users.
 *
 * Source of truth: 1_Architecture_and_Stack.md § 1.1
 */

import { Schema, model } from "mongoose";
import type { Document } from "mongoose";

export interface IGovernorate extends Document {
  nameAr: string; // e.g. "القاهرة"
  nameEn: string; // e.g. "Cairo"
  code: string; // e.g. "CAI" — uppercase, unique
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const GovernorateSchema = new Schema<IGovernorate>(
  {
    nameAr: {
      type: String,
      required: true,
      trim: true,
    },
    nameEn: {
      type: String,
      required: true,
      trim: true,
    },
    code: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true },
);

export const Governorate = model<IGovernorate>(
  "Governorate",
  GovernorateSchema,
);
