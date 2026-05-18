import type { Request, Response, NextFunction } from "express";
import { AppError } from "@/utils/AppError.js";
import { HTTPSTATUS } from "@/config/http.js";
import { ErrorCode } from "@/enums/index.js";
import { UserRole } from "@/enums/index.js";

/**
 * Firm Admin exclusive route guard. Must always be chained AFTER `protect`.
 *
 * Rationale for a dedicated middleware (not using authorize()):
 *   The `authorize()` factory is for permission-string checks on behalf of lawyers
 *   and secretaries. Admin-only endpoints (user management, firm settings) have no
 *   permission string — the `firm_admin` role itself is the gate. Conflating the
 *   two concepts in one middleware produces confusing semantics and makes it
 *   harder to reason about access control at a glance.
 *
 * Usage:
 *   router.get('/users', protect, checkSubscription, requireFirmAdmin, controller.list)
 *   router.delete('/users/:id', protect, checkSubscription, requireFirmAdmin, controller.delete)
 */
export const requireFirmAdmin = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  if (req.user?.role !== UserRole.FIRM_ADMIN) {
    return next(
      new AppError(
        "Access restricted to firm administrators.",
        HTTPSTATUS.FORBIDDEN,
        ErrorCode.INSUFFICIENT_PERMISSIONS,
      ),
    );
  }
  next();
};
