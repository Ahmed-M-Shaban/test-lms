import { StorageProvider } from "@/enums/index.js";
import type { IStorageProvider } from "@/interfaces/storage-provider.interface.js";
import { CloudinaryProvider } from "./cloudinary.provider.js";
import { SpacesProvider } from "./spaces.provider.js";
import { env } from "@/config/env.js";

// ── TD-19: Boot-time env validation ──────────────────────────────────────────
//
// If required credentials for the configured provider are missing, we fail
// loudly at startup rather than deferring the error to the first file upload.
// This surfaces misconfiguration immediately instead of silently at runtime.

const REQUIRED_VARS: Record<StorageProvider, string[]> = {
  [StorageProvider.CLOUDINARY]: [
    "CLOUDINARY_CLOUD_NAME",
    "CLOUDINARY_API_KEY",
    "CLOUDINARY_API_SECRET",
  ],
  [StorageProvider.SPACES]: ["DO_SPACES_KEY", "DO_SPACES_SECRET"],
};

const activeProvider = (env.STORAGE_PROVIDER ??
  StorageProvider.CLOUDINARY) as StorageProvider;
const missingVars = (REQUIRED_VARS[activeProvider] ?? []).filter(
  (varName) => !process.env[varName],
);

if (missingVars.length > 0) {
  console.error(
    `[StorageFactory] FATAL: Missing required env vars for storage provider "${activeProvider}": ${missingVars.join(", ")}`,
  );
  process.exit(1);
}

/**
 * StorageFactory — creates and caches provider instances.
 *
 * TWO ENTRY POINTS:
 *
 * 1. getActiveProvider()
 *    Returns the provider configured in STORAGE_PROVIDER env var.
 *    Use this for ALL new file uploads.
 *
 *    Example:
 *      const result = await getActiveProvider().upload(buffer, storageKey, mimeType);
 *
 * 2. getProvider(storageProvider)
 *    Returns the provider that matches a specific document's storageProvider field.
 *    Use this for getSignedUrl() and delete() operations on existing documents,
 *    because during migration, documents on Cloudinary and Spaces coexist in MongoDB.
 *
 *    Example:
 *      // poa.storageProvider is 'cloudinary' or 'spaces' depending on when it was uploaded
 *      const url = await getProvider(poa.storageProvider).getSignedUrl(poa.storageKey);
 *
 * SINGLETON CACHING:
 *    Providers are cached by enum value so S3Client and Cloudinary config are
 *    only initialised once per process lifetime. The cache is module-level
 *    (reset on process restart — fine for our use case).
 *
 * ADDING A NEW PROVIDER:
 *    1. Create src/storage/my-provider.ts implementing IStorageProvider
 *    2. Add its value to StorageProvider enum
 *    3. Add a case in the switch below
 *    Zero changes to service or model code required.
 */

const _cache = new Map<StorageProvider, IStorageProvider>();

export const getProvider = (provider: StorageProvider): IStorageProvider => {
  if (_cache.has(provider)) {
    return _cache.get(provider)!;
  }

  let instance: IStorageProvider;

  switch (provider) {
    case StorageProvider.SPACES:
      instance = new SpacesProvider();
      break;
    case StorageProvider.CLOUDINARY:
    default:
      instance = new CloudinaryProvider();
      break;
  }

  _cache.set(provider, instance);
  return instance;
};

/**
 * Returns the active provider for new uploads.
 * Reads STORAGE_PROVIDER from env — change the env var to switch providers
 * without any code changes.
 *
 * Valid values: 'cloudinary' | 'spaces'
 * Default:      'cloudinary' (safe fallback for current sprint)
 */
export const getActiveProvider = (): IStorageProvider => {
  return getProvider(activeProvider);
};
