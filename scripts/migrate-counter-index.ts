/**
 * migrate-counter-index.ts
 *
 * One-time migration — run BEFORE deploying Sprint 7.
 *
 * What it does:
 *   1. Stamps all existing Counter documents with counterType: 'case_file'
 *      (so they remain valid under the new unique index)
 *   2. Drops the old unique index { tenant: 1, year: 1 }
 *   3. Creates the new unique index { tenant: 1, year: 1, counterType: 1 }
 *
 * IDEMPOTENT — safe to re-run. Documents already stamped are skipped.
 * The old index drop is guarded; if it doesn't exist the script continues.
 *
 * Run:
 *   tsx src/scripts/migrate-counter-index.ts
 *   tsx src/scripts/migrate-counter-index.ts --dry-run
 */

import mongoose from "mongoose";
import { connectDB } from "@/config/db.js";

const DRY_RUN = process.argv.includes("--dry-run");

const log = (msg: string) =>
  console.log(`[${new Date().toISOString()}] ${msg}`);
const logErr = (msg: string, err?: unknown) =>
  console.error(`[${new Date().toISOString()}] ❌ ${msg}`, err ?? "");

async function migrate(): Promise<void> {
  log(`Starting Counter index migration (dry-run: ${DRY_RUN})`);

  await connectDB();
  log("MongoDB connected");

  const db = mongoose.connection.db!;
  const collection = db.collection("counters");

  // ── Step 1: Count documents needing stamp ──────────────────────────────────
  const unstamped = await collection.countDocuments({
    counterType: { $exists: false },
  });

  log(`Found ${unstamped} document(s) without counterType field`);

  if (DRY_RUN) {
    log("DRY RUN — no changes will be made. Remove --dry-run to execute.");

    const sample = await collection
      .find({ counterType: { $exists: false } })
      .limit(5)
      .toArray();

    if (sample.length > 0) {
      log("Sample documents that would be stamped:");
      sample.forEach((d) =>
        log(`  _id=${d._id}  tenant=${d.tenant}  year=${d.year}  seq=${d.seq}`),
      );
    }

    const indexes = await collection.indexes();
    log("Current indexes:");
    indexes.forEach((idx) => log(`  ${JSON.stringify(idx.key)}`));

    await mongoose.disconnect();
    return;
  }

  // ── Step 2: Stamp all existing documents with counterType: 'case_file' ─────
  if (unstamped > 0) {
    const result = await collection.updateMany(
      { counterType: { $exists: false } },
      { $set: { counterType: "case_file" } },
    );
    log(
      `✅ Stamped ${result.modifiedCount} document(s) with counterType: 'case_file'`,
    );
  } else {
    log("All documents already stamped — skipping step 1");
  }

  // ── Step 3: Drop the old unique index (guard against "not found") ──────────
  try {
    await collection.dropIndex("tenant_1_year_1");
    log("✅ Dropped old index { tenant: 1, year: 1 }");
  } catch (err: any) {
    if (err?.codeName === "IndexNotFound" || err?.code === 27) {
      log(
        "Old index { tenant: 1, year: 1 } not found — already removed or never existed",
      );
    } else {
      logErr("Failed to drop old index:", err);
      throw err;
    }
  }

  // ── Step 4: Create the new compound unique index ───────────────────────────
  try {
    await collection.createIndex(
      { tenant: 1, year: 1, counterType: 1 },
      { unique: true, name: "tenant_1_year_1_counterType_1" },
    );
    log("✅ Created new index { tenant: 1, year: 1, counterType: 1 } (unique)");
  } catch (err: any) {
    if (err?.codeName === "IndexAlreadyExists" || err?.code === 85) {
      log("New index already exists — skipping creation");
    } else {
      logErr("Failed to create new index:", err);
      throw err;
    }
  }

  // ── Step 5: Verify ─────────────────────────────────────────────────────────
  const finalIndexes = await collection.indexes();
  log("Final indexes on 'counters' collection:");
  finalIndexes.forEach((idx) =>
    log(
      `  name=${idx.name}  key=${JSON.stringify(idx.key)}  unique=${idx.unique ?? false}`,
    ),
  );

  log("─────────────────────────────────────────────");
  log("Migration complete. Safe to deploy Sprint 7.");
  log("─────────────────────────────────────────────");

  await mongoose.disconnect();
}

migrate().catch((err) => {
  logErr("Unhandled error in migration script:", err);
  process.exit(1);
});
