import passport from "@/config/passport.js";
import type { Request, Response, NextFunction } from "express";
import { AppError } from "@/utils/AppError.js";
import { HTTPSTATUS } from "@/config/http.js";

/**
 * Route-level guard. Validates the `access_token` HttpOnly cookie via the
 * Passport-JWT strategy and attaches the decoded user to `req.user`.
 *
 * Always chain first in any protected route:
 *   router.get('/route', protect, controller)
 *   router.delete('/route', protect, authorize('firm_admin'), controller)
 *   router.post('/route', protect, isSuperAdmin, controller)
 */
export const protect = (
  req: Request,
  res: Response,
  next: NextFunction,
): void => {
  passport.authenticate(
    "jwt",
    { session: false },
    (err: Error | null, user: Express.User | false) => {
      if (err) return next(err);
      if (!user)
        return next(
          new AppError(
            "You are not logged in. Please log in to get access.",
            HTTPSTATUS.UNAUTHORIZED,
          ),
        );
      req.user = user;
      next();
    },
  )(req, res, next);
};
