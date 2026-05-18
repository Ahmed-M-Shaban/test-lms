import type { Request } from "express";
import { AppError } from "@/utils/AppError.js";
import { HTTPSTATUS } from "@/config/http.js";

/**
 * Service-layer utility — NOT a route middleware.
 *
 * Called at the top of every tenant-scoped service method to extract the
 * tenant ID from the authenticated request and return it as a ready-to-spread
 * Mongoose filter object.
 *
 * ARCHITECTURE RULE: No tenant-scoped query ever runs without this filter.
 * Services that skip this call violate the multi-tenant isolation contract.
 *
 * Usage inside any service class method:
 *
 *   async getCases(req: Request) {
 *     const tenantFilter = getTenantFilter(req);
 *     return Case.find({ ...tenantFilter, status: 'active' });
 *   }
 *
 * Throws 403 if the token somehow lacks a tenantId (e.g. a Super Admin
 * accidentally hits a tenant-scoped endpoint without going through the
 * correct Super Admin route).
 */
export const getTenantFilter = (req: Request): { tenant: string } => {
  if (!req.user?.tenantId) {
    throw new AppError(
      "Tenant context is missing from this request. This endpoint requires a tenant-scoped token.",
      HTTPSTATUS.FORBIDDEN,
    );
  }
  return { tenant: req.user.tenantId };
};
