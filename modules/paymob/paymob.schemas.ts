/**
 * paymob.schemas.ts
 *
 * Zod validation schemas for the Paymob module.
 * Only a param schema is needed — the initiate endpoint has no request body.
 */

import { z } from "zod";

const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid ObjectId format");

export const initiatePaymobSchema = z.object({
  params: z.object({ id: objectId }),
});
