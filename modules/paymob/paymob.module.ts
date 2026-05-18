/**
 * paymob.module.ts
 *
 * Composition root for the Paymob integration feature.
 *
 * ── INITIALIZATION ORDER IN app.ts (§4.63) ────────────────────────────────
 *
 *   PaymentModule.getRouter()  ← MUST run first (creates PaymentService singleton)
 *   ...
 *   PaymobModule.getRouter()   ← runs after PaymentModule
 *
 * PaymobModule.getRouter() is called AFTER PaymentModule.getRouter() because
 * it needs the Payment model. However, PaymobService imports the Payment model
 * directly (not via PaymentModule.getService()) because Paymob only needs the
 * raw model for lookups — not the full PaymentService business logic.
 *
 * SINGLETON PATTERN:
 *   getService() throws if called before getRouter(). Surfaces misconfiguration
 *   at startup rather than inside a request handler.
 *
 * MOUNT IN app.ts:
 *   app.use('/api/v1/payments', PaymobModule.getRouter());
 *   (Mounted under /payments so the route is /payments/:id/paymob/initiate)
 */

import { Router } from "express";
import { protect } from "@/middleware/protect.js";
import { checkSubscription } from "@/middleware/checkSubscription.js";
import { PaymobService } from "./paymob.service.js";
import { PaymobController } from "./paymob.controller.js";
import { PaymobRoutes } from "./paymob.routes.js";
import { Payment } from "@/models/payment.model.js";

export class PaymobModule {
  private static _service: PaymobService | null = null;

  static getService(): PaymobService {
    if (!PaymobModule._service) {
      throw new Error(
        "[PaymobModule] getService() called before getRouter(). " +
          "Ensure PaymobModule.getRouter() is called in app.ts after PaymentModule.getRouter().",
      );
    }
    return PaymobModule._service;
  }

  static getRouter(): Router {
    // Layer 1: Instantiate PaymobService with the Payment model
    PaymobModule._service = new PaymobService(Payment);

    // Layer 2: Instantiate controller
    const controller = new PaymobController(PaymobModule._service);

    // Layer 3: Create router
    const paymobRouter = PaymobRoutes.create(controller);

    // Wrap with auth + subscription guards
    const guardedRouter = Router();
    guardedRouter.use(protect, checkSubscription);
    guardedRouter.use("/", paymobRouter);

    return guardedRouter;
  }
}
