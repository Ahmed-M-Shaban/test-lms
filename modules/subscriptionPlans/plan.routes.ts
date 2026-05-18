/**
 * modules/subscriptionPlans/plan.routes.ts
 *
 * All routes require [protect, isSuperAdmin].
 * Guard middleware is applied at the router level via plan.module.ts.
 */

import { Router } from "express";
import type { PlanController } from "./plan.controller.js";
import { validate } from "@/middleware/validate.js";
import {
  createPlanSchema,
  updatePlanSchema,
  planIdParamSchema,
} from "./plan.schemas.js";

export class PlanRouter {
  static create(controller: PlanController): Router {
    const router = Router();

    router
      .route("/")
      .get(controller.listPlans)
      .post(validate(createPlanSchema), controller.createPlan);

    router
      .route("/:id")
      .get(validate(planIdParamSchema), controller.getPlan)
      .patch(validate(updatePlanSchema), controller.updatePlan)
      .delete(validate(planIdParamSchema), controller.deletePlan);

    return router;
  }
}
