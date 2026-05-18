/**
 * department.model.ts
 *
 * Global collection — no `tenant` field.
 * Represents a دائرة (circuit/division) within a court.
 * Seeded once by Super Admin. Read-only for all tenant users.
 *
 * Source of truth: 1_Architecture_and_Stack.md § 1.3
 */

import { Schema, model } from "mongoose";
import type { Document, Types } from "mongoose";

export interface IDepartment extends Document {
  nameAr: string;
  nameEn: string;
  court: Types.ObjectId; // ref: Court
  specialization: string; // e.g. "مدني", "جنائي", "أحوال شخصية"
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const DepartmentSchema = new Schema<IDepartment>(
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
    court: {
      type: Schema.Types.ObjectId,
      ref: "Court",
      required: true,
    },
    specialization: {
      type: String,
      trim: true,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true },
);

DepartmentSchema.index({ court: 1 });

export const Department = model<IDepartment>("Department", DepartmentSchema);
