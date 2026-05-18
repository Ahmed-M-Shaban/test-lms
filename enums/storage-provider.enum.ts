/**
 * StorageProvider enum
 *
 * Identifies which object storage backend holds a specific file.
 * Stored on every document that has an associated file (e.g. IPowerOfAttorney.storageProvider).
 *
 * Why it's stored per-document (not just in env):
 *   During migration from Cloudinary → DigitalOcean Spaces, documents in MongoDB
 *   will be split across both providers. The service layer uses this field to route
 *   getSignedUrl() and delete() calls to the correct provider for EACH document,
 *   regardless of which provider is currently active for new uploads.
 *
 *   Migration flow:
 *     1. Set STORAGE_PROVIDER=spaces in .env → new uploads go to Spaces
 *     2. Run migrate-cloudinary-to-spaces.ts script
 *     3. Script updates storageKey + storageProvider to SPACES on each document
 *     4. After full migration, CLOUDINARY values no longer exist in the DB
 */
export enum StorageProvider {
  CLOUDINARY = "cloudinary",
  SPACES = "spaces",
}
