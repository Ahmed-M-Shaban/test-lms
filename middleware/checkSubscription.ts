import type { Request, Response, NextFunction } from "express";
import { AppError } from "@/utils/AppError.js";
import { Tenant } from "@/models/Tenant.model.js";
import { HTTPSTATUS } from "@/config/http.js";
import { ErrorCode } from "@/enums/error-code.js";
import { SubscriptionStatus } from "@/enums/index.js";

/**
 * Subscription enforcement guard. Must be chained AFTER `protect` on all
 * tenant-facing routes (except auth routes and Super Admin routes).
 *
 * Blocks access for tenants whose subscription is `suspended` or `cancelled`.
 * `past_due` issues a warning but does not block — grace period logic is
 * added in Sprint 8 once Paymob webhooks are wired up.
 *
 * Usage:
 *   router.get('/cases', protect, checkSubscription, controller)
 *
 * NOTE: Super Admin routes NEVER use this middleware — SA has no tenant.
 */
export const checkSubscription = async (
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> => {
  // Super Admin bypasses subscription checks entirely
  if (req.user?.role === "super_admin") {
    return next();
  }

  if (!req.user?.tenantId) {
    return next(new AppError("Tenant context missing.", HTTPSTATUS.FORBIDDEN));
  }

  const tenant = await Tenant.findById(req.user.tenantId).select(
    "isActive subscriptionStatus trialEndsAt",
  );

  if (!tenant || !tenant.isActive) {
    return next(
      new AppError(
        "Your firm account has been deactivated. Please contact support.",
        HTTPSTATUS.FORBIDDEN,
      ),
    );
  }

  if (
    tenant.subscriptionStatus === SubscriptionStatus.SUSPENDED ||
    tenant.subscriptionStatus === SubscriptionStatus.CANCELLED
  ) {
    return next(
      new AppError(
        "Your subscription is no longer active. Please renew to continue.",
        HTTPSTATUS.FORBIDDEN,
      ),
    );
  }

  if (
    tenant.subscriptionStatus === SubscriptionStatus.TRIAL &&
    tenant.trialEndsAt < new Date()
  ) {
    return next(
      new AppError(
        "Your trial period has expired. Please upgrade your plan to continue.",
        HTTPSTATUS.FORBIDDEN,
        ErrorCode.TRIAL_EXPIRED,
      ),
    );
  }

  // Past-due: allow access but note it (billing team will handle cutoff)
  // Strict enforcement of past_due can be toggled here in Sprint 7.
  if (tenant.subscriptionStatus === SubscriptionStatus.PAST_DUE) {
    // Allow access for now — suspension is a manual Super Admin action
    return next();
  }

  next();
};
