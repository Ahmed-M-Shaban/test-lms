import type { Request, Response, NextFunction } from "express";
import { AppError } from "@/utils/AppError.js";
import { HTTPSTATUS } from "@/config/http.js";

/**
 * Super Admin exclusive guard. Must always be chained AFTER `protect`.
 *
 * Usage:
 *   router.post('/tenants', protect, isSuperAdmin, controller)
 *
 * Using a dedicated middleware (rather than `authorize('super_admin')`) makes
 * Super Admin routes visually distinct and prevents accidental exposure if
 * a future role called 'super_admin' were ever added to the User model.
 */
export const isSuperAdmin = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  if (req.user?.role !== "super_admin") {
    return next(
      new AppError(
        "Access restricted to Super Admin only.",
        HTTPSTATUS.FORBIDDEN,
      ),
    );
  }
  next();
};
