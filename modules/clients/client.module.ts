import { Router } from "express";
import { protect } from "@/middleware/protect.js";
import { checkSubscription } from "@/middleware/checkSubscription.js";
import { ClientService } from "./client.service.js";
import { ClientController } from "./client.controller.js";
import { ClientRoutes } from "./client.routes.js";
import { PoaService } from "@/modules/powerOfAttorney/poa.service.js";
import { Client } from "@/models/client.model.js";
import { User } from "@/models/User.model.js";
import { PowerOfAttorney } from "@/models/powerOfAttorney.model.js";
import { CaseModule } from "@/modules/cases/case.module.js";
import { Case } from "@/models/case.model.js";
import { Payment } from "@/models/payment.model.js";
import { Task } from "@/models/task.model.js";

/**
 * ClientModule — the single composition root for the Client feature.
 *
 * Dependency graph:
 *   ClientService()
 *   PoaService()  ← injected into ClientController for the nested /:clientId/poas route
 *     → ClientController(clientService, poaService)
 *       → ClientRoutes.create(controller) → Router
 *
 * This is the ONLY place where ClientService, PoaService (for this module),
 * and ClientController are instantiated. No other file imports these classes directly.
 *
 * Guards [protect, checkSubscription] are applied here so that every client
 * route is automatically authentication + subscription gated.
 *
 * Usage in app.ts:
 *   import { ClientModule } from './modules/clients/client.module.js';
 *   app.use('/api/v1/clients', ClientModule.getRouter());
 */
export class ClientModule {
  static getRouter(): Router {
    // Layer 1 — data access (Mongoose models, injected as Model<T>)
    const clientService = new ClientService(
      Client,
      User,
      Case,
      Task,
      PowerOfAttorney,
    );
    const poaService = new PoaService(PowerOfAttorney, Client);

    // CaseService shared singleton from CaseModule
    const caseService = CaseModule.getService();

    // Layer 2 — business logic controller receives the service and PoaService for nested route
    const clientController = new ClientController(
      clientService,
      poaService,
      caseService,
    );

    // Layer 3 — router receives the controller and returns a configured Router
    const clientRouter = ClientRoutes.create(clientController);

    // Wrap with auth and subscription guards — any authenticated user with an active subscription can access client routes
    const guardedRouter = Router();
    guardedRouter.use(protect, checkSubscription);
    guardedRouter.use("/", clientRouter);

    return guardedRouter;
  }
}
