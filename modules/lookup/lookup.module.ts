/**
 * modules/lookup/lookup.module.ts
 *
 * Composition root for the Lookup module.
 * This is the ONLY place where LookupService and LookupController are instantiated.
 *
 * Exported router is mounted in app.ts at:
 *   app.use('/api/v1', lookupModule)
 *
 * This covers:
 *   GET /api/v1/governorates
 *   GET /api/v1/courts
 *   GET /api/v1/departments
 */

import { Router } from "express";
import { protect } from "@/middleware/protect.js";
import { LookupService } from "./lookup.service.js";
import { LookupController } from "./lookup.controller.js";
import { LookupRouter } from "./lookup.routes.js";
import { Governorate } from "@/models/governorate.model.js";
import { Court } from "@/models/court.model.js";
import { Department } from "@/models/department.model.js";

export class LookupModule {
  static getRouter(): Router {
    // Layer 1 — data access (Mongoose models, injected as Model<T>)
    const service = new LookupService(Governorate, Court, Department);

    // Layer 2 — business logic controller receives the service
    const controller = new LookupController(service);

    // Layer 3 — router receives the controller and returns a configured Router
    const lookupRouter = LookupRouter.create(controller);

    // Wrap with auth guard — any authenticated user can access lookup data
    const guardedRouter = Router();
    guardedRouter.use(protect);
    guardedRouter.use("/", lookupRouter);

    return guardedRouter;
  }
}
