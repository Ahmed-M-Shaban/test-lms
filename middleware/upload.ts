import multer from "multer";
import { AppError } from "@/utils/AppError.js";
import { HTTPSTATUS } from "@/config/http.js";

const ALLOWED_MIME_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
];

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

/**
 * Multer factory using in-memory storage (no disk writes).
 * Files arrive in `req.file.buffer` — uploaded directly to Cloudinary from RAM.
 *
 * Usage on POA routes:
 *   router.post('/', authorize(...), uploadSingle('documentFile'), validate(schema), controller.create)
 *
 * Architecture rules:
 *   §4.20 — uploadSingle MUST be placed BEFORE validate() on any route that
 *            accepts file uploads. Express's JSON parser does not process
 *            multipart/form-data — if validate() runs first, req.body is {}
 *            and all Zod field validations fail spuriously.
 *
 *   Constraint — apply ONLY on routes that need file uploads (POST /poas, PATCH /poas/:id).
 *   Never apply globally. If req.file is undefined on a POA create/update call,
 *   the service skips the upload — documentUrl remains null. This is intentional:
 *   a POA can exist without a scanned document.
 */
export const uploadSingle = (fieldName: string) =>
  multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_FILE_SIZE_BYTES },
    fileFilter: (req, file, cb) => {
      if (!ALLOWED_MIME_TYPES.includes(file.mimetype)) {
        return cb(
          new AppError(
            `Invalid file type "${file.mimetype}". Allowed: PDF, JPEG, PNG, WEBP.`,
            HTTPSTATUS.BAD_REQUEST,
          ) as unknown as null,
          false,
        );
      }
      cb(null, true);
    },
  }).single(fieldName);
