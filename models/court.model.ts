/**
 * court.model.ts
 *
 * Global collection — no `tenant` field.
 * Seeded once by Super Admin. Read-only for all tenant users.
 *
 * Source of truth: 1_Architecture_and_Stack.md § 1.2
 */

import { Schema, model } from "mongoose";
import type { Document, Types } from "mongoose";
import { CourtType } from "@/enums/court-type.enum.js";

export interface ICourt extends Document {
  nameAr: string;
  nameEn: string;
  governorate: Types.ObjectId; // ref: Governorate
  courtType: CourtType;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const CourtSchema = new Schema<ICourt>(
  {
    nameAr: {
      type: String,
      required: true,
      trim: true,
    },
    nameEn: {
      type: String,
      trim: true,
    },
    governorate: {
      type: Schema.Types.ObjectId,
      ref: "Governorate",
      required: true,
    },
    courtType: {
      type: String,
      enum: Object.values(CourtType),
      required: true,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true },
);

// Compound index for filtering courts by governorate + type
CourtSchema.index({ governorate: 1, courtType: 1 });

export const Court = model<ICourt>("Court", CourtSchema);
