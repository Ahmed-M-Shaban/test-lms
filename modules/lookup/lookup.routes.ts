/**
 * modules/lookup/lookup.routes.ts
 *
 * Read-only routes accessible to any authenticated user.
 * Guard ([protect]) applied at module level in lookup.module.ts.
 */

import { Router } from "express";
import type { LookupController } from "./lookup.controller.js";

export class LookupRouter {
  static create(controller: LookupController): Router {
    const router = Router();

    // ?governorateId=<id> is optional — returns all courts if omitted
    router.get("/governorates", controller.getGovernorates);
    router.get("/courts", controller.getCourts);
    router.get("/departments", controller.getDepartments);

    return router;
  }
}
