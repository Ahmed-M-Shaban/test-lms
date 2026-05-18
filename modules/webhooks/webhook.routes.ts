/**
 * webhook.routes.ts
 *
 * Route factory for incoming webhook endpoints.
 *
 * CRITICAL — NO AUTH MIDDLEWARE on any webhook route (§4.64).
 * Security is provided by signature verification inside each controller method.
 * Never add protect or checkSubscription to these routes.
 */

import { Router } from "express";
import type { WebhookController } from "./webhook.controller.js";

export class WebhookRoutes {
  static create(controller: WebhookController): Router {
    const router = Router();

    // POST /api/v1/webhooks/paymob
    // Public — no authentication middleware.
    // HMAC verification happens as the first operation in the controller.
    router.post("/paymob", controller.handlePaymob);

    return router;
  }
}
