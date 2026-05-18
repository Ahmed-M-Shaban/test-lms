/**
 * modules/tenants/tenant.module.ts
 *
 * Composition root for the Tenant module.
 * This is the ONLY place where TenantService and TenantController are instantiated.
 *
 * Exported router is mounted in app.ts at:
 *   app.use('/api/v1/super-admin/tenants', tenantModule)
 */

import { Router } from "express";
import { protect } from "@/middleware/protect.js";
import { isSuperAdmin } from "@/middleware/isSuperAdmin.js";
import { TenantService } from "./tenant.service.js";
import { TenantController } from "./tenant.controller.js";
import { TenantRouter } from "./tenant.routes.js";
import { Tenant } from "@/models/Tenant.model.js";
import { User } from "@/models/User.model.js";
import { SubscriptionPlan } from "@/models/subscriptionPlan.model.js";

export class TenantModule {
  static getRouter(): Router {
    // Layer 1 — data access (Mongoose models, injected as Model<T>)
    const service = new TenantService(Tenant, User, SubscriptionPlan);

    // Layer 2 — business logic controller receives the service
    const controller = new TenantController(service);

    // Layer 3 — router receives the controller and returns a configured Router
    const tenantRouter = TenantRouter.create(controller);

    // Wrap with Super Admin guard — all tenant management routes are Super Admin only
    const guardedRouter = Router();
    guardedRouter.use(protect, isSuperAdmin);
    guardedRouter.use("/", tenantRouter);

    return guardedRouter;
  }
}
