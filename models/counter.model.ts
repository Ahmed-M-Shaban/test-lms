/**
 * Counter — infrastructure model for atomic internal file number sequencing.
 *
 * One document exists per (tenant, year) pair. The `seq` field is incremented
 * atomically via $findOneAndUpdate + $inc inside a Mongoose transaction,
 * guaranteeing gap-free, collision-free sequences even under concurrent requests.
 *
 * This is a supporting model — it has no module, no controller, no routes.
 * It is only accessed via the generateInternalFileNumber() utility.
 *
 * Architecture rule: this model is NOT tenant-scoped in the traditional sense
 * (no enforceTenantScope middleware applies). The `tenant` field IS present and
 * indexed, but this collection is only ever accessed from within CaseService,
 * which is already tenant-scoped via getTenantFilter(req).
 */

import { CounterType } from "@/enums/index.js";
import { Schema, model } from "mongoose";
import type { Document, Types } from "mongoose";

export interface ICounter extends Document {
  tenant: Types.ObjectId;
  year: number;
  counterType: CounterType;
  seq: number;
}

const CounterSchema = new Schema<ICounter>(
  {
    tenant: {
      type: Schema.Types.ObjectId,
      ref: "Tenant",
      required: true,
    },
    year: {
      type: Number,
      required: true,
    },
    counterType: {
      type: String,
      enum: Object.values(CounterType),
      required: true,
      default: CounterType.CASE_FILE, // default for backward compatibility with existing records
    },
    seq: {
      type: Number,
      default: 0,
    },
  },
  {
    // No timestamps needed — this is a pure counter record
    timestamps: false,
  },
);

// One counter document per tenant per year per counter type
CounterSchema.index({ tenant: 1, year: 1, counterType: 1 }, { unique: true });

export const Counter = model<ICounter>("Counter", CounterSchema);
