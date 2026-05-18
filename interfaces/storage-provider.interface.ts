import type { StorageProvider } from "@/enums/storage-provider.enum.js";

// ── Upload result ─────────────────────────────────────────────────────────────

/**
 * Returned by IStorageProvider.upload().
 * Both fields are persisted to the database — never the signed URL.
 *
 * storageKey:    Provider-agnostic object key. Format: `{folder}/{filename}`
 *                Example: `poa-documents/tenantId-poaNumber-2025`
 *                Both providers use the same key format. CloudinaryProvider
 *                internally prepends the `lms/` namespace; SpacesProvider
 *                uses the key directly as the S3 object key.
 *
 * storageExt:    The file extension (e.g., 'pdf', 'jpg')
 *                Used for generating signed URLs and identifying file types.
 *
 * provider:      Which backend holds this file. Stored on the document so
 *                the service can route getSignedUrl/delete to the correct
 *                provider even when a migration is partially complete.
 */
export interface UploadResult {
  storageKey: string;
  storageExt: string; // ← TD-21 addition
  provider: StorageProvider;
}

// ── Provider interface ────────────────────────────────────────────────────────

/**
 * IStorageProvider — the contract every storage backend must implement.
 *
 * Design principles:
 *   - All methods are async (network I/O is unavoidable for upload/delete;
 *     signed URL generation may be local crypto but is typed async for consistency)
 *   - No provider-specific types leak through this interface
 *   - storageKey is always the normalised key (not a full URL, not a public_id with prefix)
 *   - Signed URLs are NEVER stored in the database — generate on each request
 *
 * Adding a new provider (e.g. AWS S3, GCS):
 *   1. Create `src/storage/s3.provider.ts` implementing this interface
 *   2. Add the enum value to StorageProvider
 *   3. Register in storage.factory.ts
 *   No other file changes required.
 */
export interface IStorageProvider {
  /**
   * Upload a file buffer to the storage backend.
   *
   * @param buffer     Raw file bytes (from multer memoryStorage)
   * @param storageKey Stable key to identify this file — stored in DB
   * @param mimeType   MIME type string (e.g. 'application/pdf', 'image/jpeg')
   *                   Required so Spaces sets correct Content-Type on the object.
   * @returns          { storageKey, storageExt, provider } — all must be persisted to DB
   */
  upload(
    buffer: Buffer,
    storageKey: string,
    mimeType: string,
  ): Promise<UploadResult>;

  /**
   * Permanently delete a file from the storage backend.
   * Called when replacing a document (delete old → upload new).
   * NOT called on soft-delete — physical cleanup is deferred to TD-15 / Sprint 12.
   *
   * @param storageKey The same key returned by upload()
   * @param ext The file extension
   */
  delete(storageKey: string, ext: string): Promise<void>;

  /**
   * Generate a time-limited signed URL for private file access.
   * This URL must never be stored in the database — it expires.
   * Generate fresh on every API response that includes a document.
   *
   * @param storageKey       The stable key stored in the database
   * @param ext              The file extension
   * @param expiresInSeconds Defaults to STORAGE_SIGNED_URL_EXPIRY env var (900 = 15 min)
   * @returns                A fully-qualified HTTPS URL valid for expiresInSeconds
   */
  getSignedUrl(
    storageKey: string,
    ext: string,
    expiresInSeconds?: number,
  ): Promise<string>;
}
