import { Router } from "express";
import { protect } from "@/middleware/protect.js";
import { checkSubscription } from "@/middleware/checkSubscription.js";
import { PoaService } from "./poa.service.js";
import { PoaController } from "./poa.controller.js";
import { PoaRoutes } from "./poa.routes.js";
import { PowerOfAttorney } from "@/models/powerOfAttorney.model.js";
import { Client } from "@/models/client.model.js";

/**
 * PoaModule — the single composition root for the PowerOfAttorney feature.
 *
 * Dependency graph:
 *   PoaService()
 *     → PoaController(poaService)
 *       → PoaRoutes.create(controller) → Router
 *
 * Guards [protect, checkSubscription] are applied here so that every POA
 * route is automatically authentication + subscription gated.
 *
 * Usage in app.ts:
 *   import { PoaModule } from './modules/powerOfAttorney/poa.module.js';
 *   app.use('/api/v1/poas', PoaModule.getRouter());
 */
export class PoaModule {
  static getRouter(): Router {
    // Layer 1 — data access (Mongoose models, injected as Model<T>)
    const poaService = new PoaService(PowerOfAttorney, Client);

    // Layer 2 — business logic controller receives the service
    const poaController = new PoaController(poaService);

    // Layer 3 — router receives the controller and returns a configured Router
    const poaRouter = PoaRoutes.create(poaController);

    // Wrap with auth and subscription guards — any authenticated user with an active subscription can access POA routes
    const guardedRouter = Router();
    guardedRouter.use(protect, checkSubscription);
    guardedRouter.use("/", poaRouter);

    return guardedRouter;
  }
}
