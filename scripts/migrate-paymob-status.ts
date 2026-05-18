/**
 * migrate-paymob-status.ts
 *
 * Sprint 8 pre-deploy verification script.
 *
 * All existing Payment documents have paymobStatus: null (Sprint 7 scaffold).
 * null is a valid value under the new PaymobStatus enum, so no data transform
 * is required. This script verifies no stray string values exist from manual
 * DB edits or a future bug, then exits.
 *
 * Idempotent — safe to run multiple times.
 *
 * Run:
 *   tsx src/scripts/migrate-paymob-status.ts
 *   tsx src/scripts/migrate-paymob-status.ts --dry-run
 */

import mongoose from "mongoose";
import { connectDB } from "@/config/db.js";
import { PaymobStatus } from "@/enums/paymob-status.enum.js";

const DRY_RUN = process.argv.includes("--dry-run");

const log = (msg: string) =>
  console.log(`[${new Date().toISOString()}] ${msg}`);
const logErr = (msg: string, err?: unknown) =>
  console.error(`[${new Date().toISOString()}] ❌ ${msg}`, err ?? "");

async function migrate(): Promise<void> {
  log(`Starting paymob-status migration (dry-run: ${DRY_RUN})`);

  await connectDB();
  log("MongoDB connected");

  const db = mongoose.connection.db!;
  const collection = db.collection("payments");

  // ── Step 1: Count documents with unrecognised paymobStatus values ──────────

  const validValues = [...Object.values(PaymobStatus), null];

  const strayCount = await collection.countDocuments({
    paymobStatus: { $nin: validValues },
  });

  if (strayCount > 0) {
    logErr(
      `Found ${strayCount} payment(s) with an unrecognised paymobStatus value. ` +
        "Inspect these documents before deploying Sprint 8. " +
        "Run the following query to see them:\n" +
        `  db.payments.find({ paymobStatus: { $nin: ${JSON.stringify(validValues)} } })`,
    );
    await mongoose.disconnect();
    process.exit(1);
  }

  log(
    `✅ All paymobStatus values are valid (null or one of: ${Object.values(PaymobStatus).join(", ")})`,
  );

  // ── Step 2: Count null vs stamped ─────────────────────────────────────────

  const nullCount = await collection.countDocuments({ paymobStatus: null });
  const stampedCount = await collection.countDocuments({
    paymobStatus: { $ne: null },
  });

  log(
    `   paymobStatus: null    = ${nullCount} document(s)  (expected — Sprint 7 scaffold)`,
  );
  log(
    `   paymobStatus: <value> = ${stampedCount} document(s)  (populated by Paymob webhooks)`,
  );

  if (DRY_RUN) {
    log("DRY RUN — no changes made. Remove --dry-run flag to confirm.");
    await mongoose.disconnect();
    return;
  }

  // ── Step 3: Nothing to write — migration is a verification-only operation ──

  log("─────────────────────────────────────────────");
  log("paymob-status migration: OK. Safe to deploy Sprint 8.");
  log("─────────────────────────────────────────────");

  await mongoose.disconnect();
}

migrate().catch((err) => {
  logErr("Unhandled error in migration script:", err);
  process.exit(1);
});
