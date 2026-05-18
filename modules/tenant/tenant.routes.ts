/**
 * modules/tenants/tenant.routes.ts
 *
 * All routes require [protect, isSuperAdmin] — applied at module level.
 */

import { Router } from "express";
import type { TenantController } from "./tenant.controller.js";
import { validate } from "@/middleware/validate.js";
import {
  createTenantSchema,
  updateTenantSchema,
  updateTenantStatusSchema,
  listTenantsSchema,
  tenantIdParamSchema,
} from "./tenant.schemas.js";

export class TenantRouter {
  static create(controller: TenantController): Router {
    const router = Router();

    router
      .route("/")
      .get(validate(listTenantsSchema), controller.listTenants)
      .post(validate(createTenantSchema), controller.createTenant);

    router
      .route("/:id")
      .get(validate(tenantIdParamSchema), controller.getTenant)
      .patch(validate(updateTenantSchema), controller.updateTenant)
      .delete(validate(tenantIdParamSchema), controller.deleteTenant);

    // Status transition — separate endpoint to make the intent explicit
    router.patch(
      "/:id/status",
      validate(updateTenantStatusSchema),
      controller.updateTenantStatus,
    );

    return router;
  }
}
