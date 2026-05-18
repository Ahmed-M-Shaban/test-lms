/**
 * payment.module.ts
 *
 * Composition root for the Accounting / Payment feature.
 *
 * ── INITIALIZATION ORDER IN app.ts (§4.29 — critical) ────────────────────────
 *
 *   app.use('/api/v1/tasks',    TaskModule.getRouter());      // 1st
 *   app.use('/api/v1/cases',    CaseModule.getRouter()); // 2nd
 *   app.use('/api/v1/sessions', SessionModule.getRouter());   // 3rd
 *   app.use('/api/v1/payments', PaymentModule.getRouter());   // 4th — LAST
 *
 * PaymentModule.getRouter() MUST be called AFTER CaseModule.getRouter() because it
 * calls CaseModule.getService() to retrieve the shared CaseService singleton.
 * CaseModule uses lazy initialization, so technically PaymentModule.getRouter()
 * could be called first — but the explicit ordering makes the dependency clear.
 *
 * ── DEPENDENCY GRAPH ──────────────────────────────────────────────────────────
 *
 *   CaseModule.getService()    ← shared singleton
 *     ↓
 *   PaymentService(Payment, caseService)
 *     ↓
 *   PaymentController(paymentService)
 *     ↓
 *   PaymentRoutes.create(controller) → Router
 *
 * ── SINGLETON PATTERN ─────────────────────────────────────────────────────────
 *
 * getService() throws if called before getRouter(). This is a deliberate hard fail:
 * if other modules call getService() before getRouter() has run in app.ts, the
 * startup error makes the misconfiguration immediately obvious.
 *
 * PaymentModule.getService() is called by CaseModule.getRouter() to wire up
 * the nested GET /cases/:caseId/payments and GET /cases/:caseId/financials
 * endpoints — same pattern as TaskModule.getService() for /cases/:caseId/tasks.
 */

import { Router } from "express";
import { protect } from "@/middleware/protect.js";
import { checkSubscription } from "@/middleware/checkSubscription.js";
import { PaymentService } from "./payment.service.js";
import { PaymentController } from "./payment.controller.js";
import { PaymentRoutes } from "./payment.routes.js";
import { Payment } from "@/models/payment.model.js";
import { CaseModule } from "@/modules/cases/case.module.js";

export class PaymentModule {
  // Lazy singleton — set by getRouter(), read by getService()
  private static _service: PaymentService | null = null;

  /**
   * Returns the shared PaymentService instance.
   *
   * Throws an explicit error if called before getRouter(). This surfaces
   * app.ts mount-order mistakes immediately at startup.
   *
   * Called by:
   *   - CaseModule.getRouter() — to build PaymentController for nested case routes
   */
  static getService(): PaymentService {
    if (!PaymentModule._service) {
      throw new Error(
        "[PaymentModule] getService() called before getRouter(). " +
          "Ensure PaymentModule.getRouter() is called in app.ts. " +
          "Required mount order: TaskModule → CaseModule → SessionModule → PaymentModule",
      );
    }
    return PaymentModule._service;
  }

  /**
   * Initializes the Payment module and returns a ready-to-mount Express router.
   *
   * This is the single composition root — the only place where PaymentService
   * and PaymentController are instantiated. No other file should import or
   * construct these classes directly.
   *
   * @returns Guarded Express router mounted at /api/v1/payments
   */
  static getRouter(): Router {
    // Layer 1: Get the shared CaseService singleton (lazy-init safe)
    const caseService = CaseModule.getService();

    // Layer 2: Instantiate PaymentService with its two dependencies
    PaymentModule._service = new PaymentService(Payment, caseService);

    // Layer 3: Instantiate controller with service dependency
    const controller = new PaymentController(PaymentModule._service);

    // Layer 4: Create router with all route definitions
    const paymentRouter = PaymentRoutes.create(controller);

    // Wrap with auth and subscription guards
    const guardedRouter = Router();
    guardedRouter.use(protect, checkSubscription);
    guardedRouter.use("/", paymentRouter);

    return guardedRouter;
  }
}
