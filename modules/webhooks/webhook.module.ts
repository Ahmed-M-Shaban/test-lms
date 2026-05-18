/**
 * webhook.module.ts
 *
 * Composition root for all inbound webhook handlers.
 *
 * ── INITIALIZATION ORDER IN app.ts (§4.63) ────────────────────────────────
 *
 *   PaymentModule.getRouter() ← MUST run before WebhookModule.getRouter()
 *                                because WebhookModule needs PaymentService.
 *
 * No guard middleware wraps the webhook router — the entire /webhooks prefix
 * is intentionally unauthenticated. Signature verification is the security layer.
 *
 * MOUNT IN app.ts:
 *   app.use('/api/v1/webhooks', WebhookModule.getRouter());
 */

import { Router } from "express";
import { WebhookController } from "./webhook.controller.js";
import { WebhookRoutes } from "./webhook.routes.js";
import { PaymentModule } from "@/modules/payment/payment.module.js";

export class WebhookModule {
  static getRouter(): Router {
    // Get the shared PaymentService singleton (already initialized by PaymentModule)
    const paymentService = PaymentModule.getService();

    // Layer 1: Instantiate controller with PaymentService dependency
    const controller = new WebhookController(paymentService);

    // Layer 2: Create router — NO guard middleware (§4.64)
    return WebhookRoutes.create(controller);
  }
}
