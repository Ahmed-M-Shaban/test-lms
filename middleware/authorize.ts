import type { Request, Response, NextFunction } from "express";
import { HTTPSTATUS } from "@/config/http.js";
import { AppError } from "@/utils/AppError.js";
import { ErrorCode } from "@/enums/error-code.js";
import { UserRole, type Permission } from "@/enums/index.js";

/**
 * Permission-string RBAC middleware factory. (Sprint 2 — OD-2 locked)
 *
 * Pass one or more Permission strings. The user must hold ALL of them.
 *
 * Behaviour by role:
 *   - `firm_admin`  → always passes, no permission check performed.
 *   - `lawyer`      → must have all required permissions in their stored permissions[].
 *   - `secretary`   → same as lawyer.
 *   - `super_admin` → never hits tenant routes; this middleware is not applied
 *                     to Super Admin routes.
 *
 * Usage:
 *   import { Permission } from '../enums/permission.js';
 *   router.get('/cases', protect, checkSubscription, authorize(Permission.CASES_READ), controller.list)
 *   router.post('/cases', protect, checkSubscription, authorize(Permission.CASES_WRITE), controller.create)
 *
 * NOTE: For routes that are firm_admin-only with NO permission string (e.g. user
 * management), use `requireFirmAdmin` instead. Mixing role gates and permission
 * gates in a single middleware leads to confusing semantics.
 */
export const authorize = (...required: Permission[]) => {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const user = req.user;

    if (!user) {
      return next(
        new AppError(
          "Authentication required.",
          HTTPSTATUS.UNAUTHORIZED,
          ErrorCode.ACCESS_UNAUTHORIZED,
        ),
      );
    }

    // firm_admin is omnipotent within their tenant — short-circuit before any
    // permission array check. firm_admin has no permissions[] stored in the DB.
    if (user.role === UserRole.FIRM_ADMIN) {
      return next();
    }

    // All other roles must hold every required permission in their stored array.
    const userPermissions: string[] = (user as any).permissions ?? [];
    const hasAll = required.every((p) => userPermissions.includes(p));

    if (!hasAll) {
      return next(
        new AppError(
          "You do not have permission to perform this action.",
          HTTPSTATUS.FORBIDDEN,
          ErrorCode.INSUFFICIENT_PERMISSIONS,
        ),
      );
    }

    next();
  };
};
