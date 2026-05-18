// src/modules/cases/case.module.ts
import { Router } from "express";
import { protect } from "../../middleware/protect.js";
import { checkSubscription } from "../../middleware/checkSubscription.js";
import { CaseService } from "./case.service.js";
import { CaseController } from "./case.controller.js";
import { CaseRoutes } from "./case.routes.js";
import { Case } from "../../models/case.model.js";
import { Client } from "../../models/client.model.js";
import { Tenant } from "../../models/Tenant.model.js";
import { PowerOfAttorney } from "../../models/powerOfAttorney.model.js";
import { TaskController } from "@/modules/tasks/task.controller.js";
import { TaskModule } from "@/modules/tasks/task.module.js";
import { Payment } from "@/models/payment.model.js";
import { PaymentController } from "@/modules/payment/payment.controller.js";
import { PaymentModule } from "@/modules/payment/payment.module.js";

/**
 * CaseModule — the single composition root for the Case Management feature.
 *
 * Dependency graph:
 *   CaseService(Case, Client, Tenant, PowerOfAttorney)
 *     → CaseController(caseService)
 *       → CaseRoutes.create(controller) → Router
 *
 * This is the ONLY place where CaseService and CaseController are instantiated.
 * No other file imports or constructs these classes.
 *
 * CaseService is also exported for injection into ClientModule,
 * which needs it to serve the nested GET /clients/:clientId/cases endpoint.
 *
 * Usage in app.ts:
 *   import { CaseModule } from './modules/cases/case.module.js';
 *   app.use('/api/v1/cases', CaseModule.getRouter());
 *
 * Usage in client.module.ts (nested endpoint):
 *   import { CaseModule } from '../cases/case.module.js';
 *   const caseService = CaseModule.getService();
 */
export class CaseModule {
  // Lazy singleton — instantiated once on first call
  private static _service: CaseService | null = null;

  /**
   * Returns the shared CaseService instance.
   * Used by ClientModule to inject into ClientController for the nested cases route.
   * Calling this multiple times returns the same instance.
   */
  static getService(): CaseService {
    if (!CaseModule._service) {
      CaseModule._service = new CaseService(
        Case,
        Client,
        Tenant,
        PowerOfAttorney,
        Payment,
      );
    }
    return CaseModule._service;
  }

  static getRouter(): Router {
    // Layer 1: Instantiate service (singleton)
    const caseService = CaseModule.getService();

    // Layer 2: Instantiate controller with service dependency
    const controller = new CaseController(caseService);

    // Layer 3: Build a TaskController for the nested GET /:caseId/tasks route.
    //
    // TaskModule.getService() throws if TaskModule.getRouter() has not been called yet.
    //
    // Production (normal):  app.ts calls TaskModule.getRouter() before this method →
    //                       try block succeeds → nested route is registered.
    // Unit tests / isolation: TaskModule not initialized →
    //                          catch block warns + omits the nested route gracefully.
    let taskController: TaskController | undefined;

    try {
      const taskService = TaskModule.getService();
      taskController = new TaskController(taskService);
    } catch {
      console.warn(
        "[CaseModule] TaskModule.getService() failed — " +
          "GET /cases/:caseId/tasks will NOT be registered. " +
          "Ensure TaskModule.getRouter() is called BEFORE CaseModule.getRouter() in app.ts.",
      );
    }

    let paymentController: PaymentController | undefined;
    try {
      const paymentService = PaymentModule.getService();
      paymentController = new PaymentController(paymentService);
    } catch (error) {
      console.warn(
        "[CaseModule] PaymentModule.getService() failed — " +
          "GET /cases/:caseId/payments and GET /cases/:caseId/financials will NOT be registered. " +
          "Ensure PaymentModule.init() is called BEFORE CaseModule.getRouter() in app.ts.",
      );
    }

    // Layer 4: Create router with controller methods and route-specific middleware
    const caseRouter = CaseRoutes.create(
      controller,
      taskController,
      paymentController,
    );

    // Wrap with auth and subscription guards
    const guardedRouter = Router();
    guardedRouter.use(protect, checkSubscription);
    guardedRouter.use("/", caseRouter);

    return guardedRouter;
  }
}
