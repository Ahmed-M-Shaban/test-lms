/**
 * paymob.routes.ts
 *
 * Route factory — receives an already-instantiated controller.
 * [protect, checkSubscription] applied at module level in PaymobModule.
 *
 * Single route: POST /:id/paymob/initiate
 * This router is mounted under /api/v1/payments in app.ts, so the full
 * path becomes: POST /api/v1/payments/:id/paymob/initiate
 */

import { Router } from "express";
import type { PaymobController } from "./paymob.controller.js";
import { authorize } from "@/middleware/authorize.js";
import { validate } from "@/middleware/validate.js";
import { Permission } from "@/enums/index.js";
import { initiatePaymobSchema } from "./paymob.schemas.js";

export class PaymobRoutes {
  static create(controller: PaymobController): Router {
    const router = Router();

    // POST /api/v1/payments/:id/paymob/initiate
    // Guard chain: protect → checkSubscription → authorize(PAYMENTS_WRITE)
    //              → validate → controller
    // "paymob" is a static segment — registered after /:id resource routes
    // in the payments router context (app.ts mounts them at /api/v1/payments)
    router.post(
      "/:id/paymob/initiate",
      authorize(Permission.PAYMENTS_WRITE),
      validate(initiatePaymobSchema),
      controller.initiateCheckout,
    );

    return router;
  }
}
