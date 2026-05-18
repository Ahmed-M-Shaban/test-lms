/**
 * migrate-cloudinary-to-spaces.ts
 *
 * Migrates all POA documents from Cloudinary → DigitalOcean Spaces.
 *
 * HOW IT WORKS:
 *   1. Connects to MongoDB
 *   2. Finds all POA documents where storageProvider === 'cloudinary' and storageKey is set
 *   3. For each document:
 *      a. Generates a short-lived Cloudinary signed download URL
 *      b. Downloads the file bytes via Node 20 built-in fetch
 *      c. Uploads the bytes to Spaces via SpacesProvider
 *      d. Updates MongoDB: storageKey (same value) + storageProvider → 'spaces'
 *   4. Logs every step with timing
 *   5. Exits with code 0 on full success, code 1 if any document failed
 *
 * IDEMPOTENCY:
 *   The script queries storageProvider === 'cloudinary' on each run.
 *   Documents already migrated (storageProvider === 'spaces') are skipped.
 *   Safe to re-run after a failure — only incomplete documents are retried.
 *
 * DRY RUN:
 *   Pass --dry-run to preview what would be migrated without touching anything.
 *   node -r tsx/esm src/scripts/migrate-cloudinary-to-spaces.ts --dry-run
 *
 * RUN COMMAND (after STORAGE_PROVIDER=spaces is set in .env):
 *   tsx src/scripts/migrate-cloudinary-to-spaces.ts
 *   tsx src/scripts/migrate-cloudinary-to-spaces.ts --dry-run
 *
 * PREREQUISITES:
 *   1. STORAGE_PROVIDER=spaces in .env (so new uploads go to Spaces)
 *   2. DO_SPACES_KEY, DO_SPACES_SECRET, DO_SPACES_REGION, DO_SPACES_BUCKET set
 *   3. CLOUDINARY_* credentials still present (needed to download existing files)
 *   4. MongoDB running and accessible
 *
 * POST-MIGRATION:
 *   After the script completes successfully and you have verified documents in Spaces:
 *   1. Optionally delete Cloudinary assets manually from the Cloudinary dashboard
 *      (or leave them — they don't cost extra on storage-based plans)
 *   2. Remove CLOUDINARY_* from .env if Cloudinary is no longer needed
 *   3. Keep CLOUDINARY_* in .env.example with a comment marking them as deprecated
 *
 * BATCH SIZE:
 *   Processes BATCH_SIZE documents at a time (default: 10) to avoid overwhelming
 *   either service with parallel requests. Adjust via MIGRATION_BATCH_SIZE env var.
 */

import mongoose from "mongoose";
import { v2 as cloudinary } from "cloudinary";
import { connectDB } from "@/config/db.js";
import { env } from "@/config/env.js";
import { PowerOfAttorney } from "@/models/powerOfAttorney.model.js";
import { SpacesProvider } from "@/storage/spaces.provider.js";
import { StorageProvider } from "@/enums/storage-provider.enum.js";

// ── Configuration ─────────────────────────────────────────────────────────────

const DRY_RUN = process.argv.includes("--dry-run");
const BATCH_SIZE = parseInt(process.env["MIGRATION_BATCH_SIZE"] ?? "10", 10);
// Download URL expiry — only needs to survive the upload window (5 minutes is ample)
const DOWNLOAD_EXPIRY_SECONDS = 300;
// Cloudinary namespace prefix (must match CloudinaryProvider.FOLDER_PREFIX)
const CLOUDINARY_FOLDER_PREFIX = "lms";

// ── Logging helpers ───────────────────────────────────────────────────────────

const log = (msg: string) =>
  console.log(`[${new Date().toISOString()}] ${msg}`);
const logErr = (msg: string, err?: unknown) =>
  console.error(`[${new Date().toISOString()}] ❌ ${msg}`, err ?? "");

// ── Core download helper ──────────────────────────────────────────────────────

/**
 * Generate a short-lived Cloudinary signed download URL and fetch the bytes.
 *
 * Cloudinary stores assets as `type: 'authenticated'` (set in CloudinaryProvider.upload).
 * Private assets cannot be accessed via their direct URL — we must sign the request.
 */
async function downloadFromCloudinary(
  storageKey: string,
): Promise<{ buffer: Buffer; mimeType: string }> {
  const publicId = `${CLOUDINARY_FOLDER_PREFIX}/${storageKey}`;
  const expiresAt = Math.floor(Date.now() / 1000) + DOWNLOAD_EXPIRY_SECONDS;

  // private_download_url generates an HMAC-signed URL valid until expiresAt
  const signedUrl = cloudinary.utils.private_download_url(publicId, "auto", {
    expires_at: expiresAt,
    attachment: false,
  });

  const response = await fetch(signedUrl);

  if (!response.ok) {
    throw new Error(
      `Cloudinary download failed: HTTP ${response.status} ${response.statusText} for key="${storageKey}"`,
    );
  }

  const contentType =
    response.headers.get("content-type") ?? "application/octet-stream";
  // Strip any charset suffix: 'application/pdf; charset=utf-8' → 'application/pdf'
  const mimeType = contentType.split(";")[0]!.trim();

  const arrayBuffer = await response.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  return { buffer, mimeType };
}

// ── Main migration function ───────────────────────────────────────────────────

async function migrate(): Promise<void> {
  log(`Starting Cloudinary → Spaces migration (dry-run: ${DRY_RUN})`);
  log(`Batch size: ${BATCH_SIZE}`);

  // ── Setup ─────────────────────────────────────────────────────────────────

  cloudinary.config({
    cloud_name: env.CLOUDINARY_CLOUD_NAME,
    api_key: env.CLOUDINARY_API_KEY,
    api_secret: env.CLOUDINARY_API_SECRET,
  });

  if (!env.DO_SPACES_KEY || !env.DO_SPACES_SECRET) {
    logErr(
      "DO_SPACES_KEY and DO_SPACES_SECRET must be set before running migration.",
    );
    process.exit(1);
  }

  const spacesProvider = new SpacesProvider();

  await connectDB();
  log("MongoDB connected");

  // ── Count documents to migrate ────────────────────────────────────────────

  const totalToMigrate = await PowerOfAttorney.countDocuments({
    storageProvider: StorageProvider.CLOUDINARY,
    storageKey: { $ne: null },
  });

  if (totalToMigrate === 0) {
    log(
      "✅ No documents to migrate. All POAs are already on Spaces (or have no document).",
    );
    await mongoose.disconnect();
    return;
  }

  log(`Found ${totalToMigrate} document(s) to migrate`);

  if (DRY_RUN) {
    log("DRY RUN — no changes will be made. Remove --dry-run to execute.");
    const sample = await PowerOfAttorney.find({
      storageProvider: StorageProvider.CLOUDINARY,
      storageKey: { $ne: null },
    })
      .select("_id poaNumber poaYear storageKey tenant")
      .limit(5)
      .lean();
    log("Sample of documents that would be migrated:");
    sample.forEach((d) =>
      log(
        `  _id=${d._id}  poaNumber=${d.poaNumber}  year=${d.poaYear}  key=${d.storageKey}`,
      ),
    );
    await mongoose.disconnect();
    return;
  }

  // ── Process in batches ────────────────────────────────────────────────────

  let migrated = 0;
  let failed = 0;
  let skip = 0;

  while (true) {
    const batch = await PowerOfAttorney.find({
      storageProvider: StorageProvider.CLOUDINARY,
      storageKey: { $ne: null },
    })
      .select("_id poaNumber poaYear storageKey tenant")
      .skip(skip)
      .limit(BATCH_SIZE)
      .lean();

    if (batch.length === 0) break;

    log(
      `Processing batch: documents ${skip + 1}–${skip + batch.length} of ${totalToMigrate}`,
    );

    // Process each document in the batch concurrently within the batch
    const results = await Promise.allSettled(
      batch.map(async (doc) => {
        const start = Date.now();
        const key = doc.storageKey!;

        try {
          // 1. Download from Cloudinary
          const { buffer, mimeType } = await downloadFromCloudinary(key);

          // 2. Upload to Spaces (storageKey stays the same — only provider changes)
          await spacesProvider.upload(buffer, key, mimeType);

          // 3. Update MongoDB
          await PowerOfAttorney.updateOne(
            { _id: doc._id },
            { $set: { storageProvider: StorageProvider.SPACES } },
          );

          const elapsed = Date.now() - start;
          log(
            `  ✅ Migrated _id=${doc._id}  key=${key}  size=${buffer.length}B  ${elapsed}ms`,
          );
        } catch (err) {
          logErr(`  Failed _id=${doc._id}  key=${key}`, err);
          throw err; // surfaces in allSettled as 'rejected'
        }
      }),
    );

    // Tally results
    for (const result of results) {
      if (result.status === "fulfilled") {
        migrated++;
      } else {
        failed++;
      }
    }

    // If all in this batch failed, abort — likely a credentials or connectivity issue
    const batchFailed = results.filter((r) => r.status === "rejected").length;
    if (batchFailed === batch.length) {
      logErr(
        `Entire batch failed (${batchFailed}/${batch.length}). ` +
          "Aborting to prevent partial migration. Fix the error and re-run — " +
          "the script is idempotent and will resume where it left off.",
      );
      break;
    }

    // Only advance skip by the number of FAILED documents.
    // Successfully migrated documents no longer match the query filter
    // (storageProvider changed to 'spaces'), so the next query naturally
    // returns the next unprocessed batch from offset 0.
    // For failed documents, we want to retry them, so skip stays 0 unless
    // we decide to skip past them (not implemented — re-run handles retries).
    skip = 0; // Reset to 0 — migrated docs fall out of the query automatically
  }

  // ── Summary ───────────────────────────────────────────────────────────────

  log("─────────────────────────────────────────────");
  log(`Migration complete`);
  log(`  ✅ Migrated: ${migrated}`);
  log(`  ❌ Failed:   ${failed}`);
  log(`  📦 Total:    ${totalToMigrate}`);
  log("─────────────────────────────────────────────");

  if (failed > 0) {
    log(
      `${failed} document(s) failed. Re-run the script to retry — it is idempotent.`,
    );
  } else {
    log("All documents successfully migrated to DigitalOcean Spaces.");
    log(
      "Next steps:\n" +
        "  1. Verify a sample of documents are accessible in Spaces (DO console)\n" +
        "  2. Verify signed URLs work via the API (GET /poas/:id)\n" +
        "  3. Remove CLOUDINARY_* from .env if Cloudinary is no longer needed\n" +
        "  4. Optionally clean up Cloudinary assets via the Cloudinary dashboard",
    );
  }

  await mongoose.disconnect();
  process.exit(failed > 0 ? 1 : 0);
}

// ── Entry point ───────────────────────────────────────────────────────────────

migrate().catch((err) => {
  logErr("Unhandled error in migration script:", err);
  process.exit(1);
});
