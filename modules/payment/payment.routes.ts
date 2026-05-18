/**
 * payment.routes.ts
 *
 * Route factory — receives an already-instantiated controller.
 * [protect, checkSubscription] applied at module level in PaymentModule.
 *
 * ── CRITICAL ROUTE ORDERING (§4.27) ──────────────────────────────────────────
 *
 * Static segments MUST be registered BEFORE dynamic /:id params.
 *
 *   1. GET  /reports/summary  ← static nested path — MUST be FIRST
 *   2. GET  /                 ← collection list
 *   3. POST /                 ← collection create (multipart)
 *   4. DELETE /:id/receipt    ← static sub-path on param — before plain DELETE /:id
 *   5. GET  /:id              ← single resource
 *   6. PATCH /:id             ← update (multipart)
 *   7. DELETE /:id            ← soft-delete
 *
 * ── MULTIPART ORDER (§4.23) ───────────────────────────────────────────────────
 *
 * uploadSingle('receiptFile') MUST come BEFORE validate(schema) on any route
 * that accepts a receipt file. Express's JSON body parser does not process
 * multipart/form-data — if validate() runs first, req.body is {} and all Zod
 * field validations fail spuriously.
 */

import { Router } from "express";
import type { PaymentController } from "./payment.controller.js";
import { authorize } from "@/middleware/authorize.js";
import { validate } from "@/middleware/validate.js";
import { uploadSingle } from "@/middleware/upload.js";
import { Permission } from "@/enums/index.js";
import {
  createPaymentSchema,
  updatePaymentSchema,
  listPaymentsQuerySchema,
  reportQuerySchema,
  paymentIdParamSchema,
  listByCaseSchema,
  caseFinancialsParamSchema,
} from "./payment.schemas.js";

export class PaymentRoutes {
  static create(controller: PaymentController): Router {
    const router = Router();

    // ── Static routes — MUST come before /:id ─────────────────────────────────

    // GET /api/v1/payments/reports/summary
    // "reports" is a static string — registered FIRST to prevent Express
    // from parsing it as a MongoDB ObjectId in the /:id routes below.
    router.get(
      "/reports/summary",
      authorize(Permission.PAYMENTS_READ),
      validate(reportQuerySchema),
      controller.getReportSummary,
    );

    // ── Collection routes ─────────────────────────────────────────────────────

    // GET /api/v1/payments
    router.get(
      "/",
      authorize(Permission.PAYMENTS_READ),
      validate(listPaymentsQuerySchema),
      controller.listPayments,
    );

    // POST /api/v1/payments
    // uploadSingle BEFORE validate (§4.23) — receiptFile is optional
    router.post(
      "/",
      authorize(Permission.PAYMENTS_WRITE),
      uploadSingle("receiptFile"),
      validate(createPaymentSchema),
      controller.createPayment,
    );

    // ── Static sub-paths on /:id — BEFORE plain /:id routes ──────────────────

    // DELETE /api/v1/payments/:id/receipt
    // "receipt" is a static string — MUST be registered before DELETE /:id
    router.delete(
      "/:id/receipt",
      authorize(Permission.PAYMENTS_WRITE),
      validate(paymentIdParamSchema),
      controller.removeReceipt,
    );

    // ── Single resource routes ────────────────────────────────────────────────

    // GET /api/v1/payments/:id
    router.get(
      "/:id",
      authorize(Permission.PAYMENTS_READ),
      validate(paymentIdParamSchema),
      controller.getPaymentById,
    );

    // PATCH /api/v1/payments/:id
    // uploadSingle BEFORE validate (§4.23) — receiptFile is optional on update
    router.patch(
      "/:id",
      authorize(Permission.PAYMENTS_WRITE),
      uploadSingle("receiptFile"),
      validate(updatePaymentSchema),
      controller.updatePayment,
    );

    // DELETE /api/v1/payments/:id  (soft-delete)
    router.delete(
      "/:id",
      authorize(Permission.PAYMENTS_WRITE),
      validate(paymentIdParamSchema),
      controller.softDeletePayment,
    );

    return router;
  }

  /**
   * createNestedCaseRoutes — registers the two case-nested payment endpoints.
   *
   * These are mounted inside CaseRoutes.create() when a PaymentController is
   * available (§4.29 / Sprint 7 handoff §11). They use the :caseId param
   * already established by CaseRoutes.
   *
   * Called exclusively from CaseRoutes.create():
   *   router.use('/', PaymentRoutes.createNestedCaseRoutes(paymentController));
   */
  static createNestedCaseRoutes(controller: PaymentController): Router {
    const nestedRouter = Router({ mergeParams: true });

    // GET /api/v1/cases/:caseId/payments
    nestedRouter.get(
      "/:caseId/payments",
      authorize(Permission.PAYMENTS_READ),
      validate(listByCaseSchema),
      controller.listPaymentsByCase,
    );

    // GET /api/v1/cases/:caseId/financials
    nestedRouter.get(
      "/:caseId/financials",
      authorize(Permission.PAYMENTS_READ),
      validate(caseFinancialsParamSchema),
      controller.getCaseFinancials,
    );

    return nestedRouter;
  }
}
