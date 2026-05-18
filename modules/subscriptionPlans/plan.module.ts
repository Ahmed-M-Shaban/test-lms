/**
 * modules/subscriptionPlans/plan.module.ts
 *
 * Composition root for the SubscriptionPlan module.
 * This is the ONLY place where PlanService and PlanController are instantiated.
 *
 * Exported router is mounted in app.ts at:
 *   app.use('/api/v1/super-admin/plans', PlanModule.getRouter())
 */

import { Router } from "express";
import { protect } from "@/middleware/protect.js";
import { isSuperAdmin } from "@/middleware/isSuperAdmin.js";
import { PlanService } from "./plan.service.js";
import { PlanController } from "./plan.controller.js";
import { PlanRouter } from "./plan.routes.js";
import { SubscriptionPlan } from "@/models/subscriptionPlan.model.js";
import { Tenant } from "@/models/Tenant.model.js";

export class PlanModule {
  static getRouter(): Router {
    // Layer 1 — data access (Mongoose models, injected as Model<T>)
    const service = new PlanService(SubscriptionPlan, Tenant);

    // Layer 2 — business logic controller receives the service
    const controller = new PlanController(service);

    // Layer 3 — router receives the controller and returns a configured Router
    const planRouter = PlanRouter.create(controller);

    // Wrap with Super Admin guard — all plan management routes are Super Admin only
    const guardedRouter = Router();
    guardedRouter.use(protect, isSuperAdmin);
    guardedRouter.use("/", planRouter);

    return guardedRouter;
  }
}
