import type { Request, Response, NextFunction } from "express";
import { z } from "zod";

/**
 * Validate request body, query, and params against a Zod schema.
 *
 * Usage:
 *   router.post('/route', validate(MySchema), controller)
 *
 * The schema must wrap its fields under `body`, `query`, and/or `params` keys:
 *   const MySchema = z.object({
 *     body: z.object({ email: z.string().email() }),
 *   });
 *
 * On failure, the ZodError is forwarded to the centralized errorHandler which
 * transforms it into a structured 422 response with field-level detail.
 *
 * Uses `safeParse` (not `parse`) to avoid throwing synchronously — the result
 * is inspected and we call `next(error)` explicitly for predictable flow.
 *
 * Zod v4 note: `AnyZodObject` was removed in v4. We use `z.ZodType` — the
 * base class that covers all schema types including `z.object(...)`.
 */
export const validate =
  (schema: z.ZodType) =>
  (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse({
      body: req.body,
      query: req.query,
      params: req.params,
    });

    if (!result.success) {
      next(result.error);
      return;
    }

    next();
  };
