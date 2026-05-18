import { v2 as cloudinary } from "cloudinary";
import type { UploadApiResponse } from "cloudinary";
import { env } from "@/config/env.js";

cloudinary.config({
  cloud_name: env.CLOUDINARY_CLOUD_NAME,
  api_key: env.CLOUDINARY_API_KEY,
  api_secret: env.CLOUDINARY_API_SECRET,
});

/**
 * Upload a file buffer to Cloudinary via a writable upload stream.
 *
 * @param buffer   - Raw file buffer from multer memoryStorage (req.file.buffer)
 * @param folder   - Cloudinary folder path, e.g. 'lms/poa-documents'
 * @param publicId - Optional stable public_id. For POAs use: `${tenantId}-${poaNumber}-${poaYear}`
 *
 * @returns Cloudinary UploadApiResponse — caller must persist both:
 *   result.secure_url  → stored as documentUrl
 *   result.public_id   → stored as documentPublicId (required for future deletion/replacement)
 *
 * Architecture rule §4.19: every Cloudinary-backed URL field MUST be accompanied
 * by a paired *PublicId field. Never reconstruct public_id from the URL string.
 */
export const uploadToCloudinary = (
  buffer: Buffer,
  folder: string,
  publicId?: string,
): Promise<UploadApiResponse> => {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder,
        public_id: publicId ?? "", // Cloudinary will generate a unique public_id if not provided
        resource_type: "auto", // handles PDF and images transparently
        overwrite: true, // Allow overwriting existing file with same public_id
        invalidate: true, // bust Cloudinary CDN cache on replacement
      },
      (error, result) => {
        if (error || !result) {
          return reject(error ?? new Error("Cloudinary upload failed"));
        } else {
          resolve(result as UploadApiResponse);
        }
      },
    );

    // Write the buffer to the upload stream
    stream.end(buffer);
  });
};

/**
 * Delete a file from Cloudinary by its stored public_id.
 *
 * Call when:
 *   - A POA document is being replaced (delete old before uploading new)
 *   - Physical cleanup jobs run against soft-deleted POA records (TD-15, Sprint 12)
 *
 * NOTE: PoaService.deletePoa does NOT call this — physical deletion is deferred
 * to a scheduled cleanup job (TD-15). Soft-delete only during the POA lifecycle.
 */
export const deleteFromCloudinary = async (publicId: string): Promise<void> => {
  await cloudinary.uploader.destroy(publicId, { resource_type: "auto" });
};
