/**
 * subscriptionPlan.model.ts
 *
 * Global collection — no `tenant` field.
 * Managed exclusively by Super Admin.
 *
 * Source of truth: 1_Architecture_and_Stack.md § 1.4
 */

import { Schema, model } from "mongoose";
import type { Document } from "mongoose";

export interface ISubscriptionPlan extends Document {
  name: string; // machine-readable slug, e.g. "starter"
  nameAr: string; // Arabic display name
  monthlyPrice: number; // EGP
  annualPrice: number; // EGP (discounted)
  maxUsers: number; // -1 = unlimited
  maxActiveCases: number; // -1 = unlimited
  maxStorageMb: number;
  features: string[];
  isActive: boolean;
  isDefault: boolean; // Only ONE plan should have isDefault: true
  createdAt: Date;
  updatedAt: Date;
}

const SubscriptionPlanSchema = new Schema<ISubscriptionPlan>(
  {
    name: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    nameAr: {
      type: String,
      required: true,
      trim: true,
    },
    monthlyPrice: {
      type: Number,
      required: true,
      min: 0,
    },
    annualPrice: {
      type: Number,
      required: true,
      min: 0,
    },
    maxUsers: {
      type: Number,
      required: true,
      default: 5,
      // -1 means unlimited
    },
    maxActiveCases: {
      type: Number,
      required: true,
      default: 50,
      // -1 means unlimited
    },
    maxStorageMb: {
      type: Number,
      required: true,
      default: 1024,
    },
    features: [{ type: String }],
    isActive: {
      type: Boolean,
      default: true,
    },
    isDefault: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: true },
);

export const SubscriptionPlan = model<ISubscriptionPlan>(
  "SubscriptionPlan",
  SubscriptionPlanSchema,
);
