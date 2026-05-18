/**
 * fileNumber.ts
 *
 * Atomic sequence generation for tenant-scoped, year-reset counters.
 *
 * CRITICAL — TRANSACTION REQUIREMENT:
 *   Both exported wrappers MUST be called with the same ClientSession used
 *   for the parent DB write (Case creation or Payment creation). If the
 *   outer transaction aborts, the counter increment rolls back automatically,
 *   maintaining a gap-free sequence.
 *
 *   Never call these functions outside a transaction.
 *
 * REPLICA SET REQUIREMENT:
 *   MongoDB must run as a replica set or Atlas cluster.
 *   For local dev: `mongod --replSet rs0`.
 *
 * ── Sequence formats ──────────────────────────────────────────────────────────
 *   Case file:  generateInternalFileNumber(tenantId, session) → "2025-0001"
 *   Invoice:    generateInvoiceNumber(tenantId, session)      → "INV-2025-0001"
 */

import type { ClientSession, Types } from "mongoose";
import { Counter } from "../models/counter.model.js";
import { CounterType } from "@/enums/index.js";

/**
 * Core utility — atomically increments the counter for (tenant, year, counterType)
 * and returns the formatted sequence string.
 *
 * @param tenantId    - The tenant ObjectId (or its string representation)
 * @param counterType - Which sequence to use (CASE_FILE or INVOICE)
 * @param prefix      - Optional string prefix (e.g. "INV-"). Empty string = no prefix.
 * @param session     - Active Mongoose ClientSession from the caller's transaction.
 *                      Required — see transaction requirement above.
 */
export async function generateSequence(
  tenantId: Types.ObjectId | string,
  counterType: CounterType,
  prefix: string,
  session: ClientSession,
): Promise<string> {
  const year = new Date().getFullYear();

  const counter = await Counter.findOneAndUpdate(
    { tenant: tenantId, year, counterType },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: "after", session },
  );

  // Zero-pad to 4 digits: 1 → "0001", 42 → "0042", 1000 → "1000"
  const padded = String(counter!.seq).padStart(4, "0");
  return prefix ? `${prefix}${year}-${padded}` : `${year}-${padded}`;
}

/**
 * Generates a case internal file number.
 * Format: `{YYYY}-{NNNN}` — e.g. "2025-0001"
 */
export async function generateInternalFileNumber(
  tenantId: Types.ObjectId | string,
  session: ClientSession,
): Promise<string> {
  return generateSequence(tenantId, CounterType.CASE_FILE, "", session);
}

/**
 * Generates an invoice reference number.
 * Format: `INV-{YYYY}-{NNNN}` — e.g. "INV-2025-0001"
 */
export async function generateInvoiceNumber(
  tenantId: Types.ObjectId | string,
  session: ClientSession,
): Promise<string> {
  return generateSequence(tenantId, CounterType.INVOICE, "INV-", session);
}
