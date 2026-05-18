// src/modules/cases/case.routes.ts
import { Router } from "express";
import type { CaseController } from "./case.controller.js";
import { authorize } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import { uploadSingle } from "../../middleware/upload.js";
import { Permission } from "../../enums/index.js";
import {
  createCaseSchema,
  updateCaseSchema,
  caseStatusSchema,
  caseQuerySchema,
  uploadCaseDocumentSchema,
  removeCaseDocumentSchema,
  caseIdParamSchema,
} from "./case.schemas.js";
import {
  listCasesTasksQuerySchema,
  listCaseTasksQuerySchema,
} from "@/modules/tasks/task.schemas.js";
import type { TaskController } from "@/modules/tasks/task.controller.js";
import type { PaymentController } from "@/modules/payment/payment.controller.js";
import { PaymentRoutes } from "../payment/payment.routes.js";

/**
 * CaseRoutes factory — receives an already-instantiated controller.
 *
 * Middleware chain per route:
 *   [protect, checkSubscription] applied at mount time in CaseModule.
 *   Per-route: authorize(Permission.X) → [uploadSingle?] → validate(schema) → controller
 *
 * Route ordering rules applied here:
 *
 * 1. Static sub-paths BEFORE dynamic params (§4.27):
 *    - GET    /          (collection)
 *    - POST   /          (collection)
 *    - GET    /:id       (single)
 *    - PATCH  /:id/status  ← static "status" segment registered BEFORE /:id patch
 *    - PATCH  /:id
 *    - DELETE /:id
 *    - POST   /:id/documents  ← after /:id routes, but static within nested
 *    - DELETE /:id/documents/:documentId
 *
 * 2. uploadSingle('documentFile') MUST come BEFORE validate() on multipart routes (§4.23):
 *    Express's JSON parser does not process multipart/form-data — if validate()
 *    runs first, req.body is {} and all Zod field validations fail spuriously.
 */
export class CaseRoutes {
  /**
   * @param controller     - CaseController instance (required)
   * @param taskController - TaskController instance (optional, injected by CaseModule
   *                         after TaskModule has been initialized in app.ts)
   * @param paymentController - PaymentController instance (optional, injected by CaseModule
   *                           after PaymentModule has been initialized in app.ts)
   */
  static create(
    controller: CaseController,
    taskController?: TaskController,
    paymentController?: PaymentController,
  ): Router {
    const router = Router();

    // ── Collection routes ─────────────────────────────────────────────────────

    router.get(
      "/",
      authorize(Permission.CASES_READ),
      validate(caseQuerySchema),
      controller.getCases,
    );

    router.post(
      "/",
      authorize(Permission.CASES_WRITE),
      validate(createCaseSchema),
      controller.createCase,
    );

    // ── Static sub-paths on /:id — registered BEFORE plain /:id ──────────────

    router.get(
      "/:id/documents/:documentId/signed-url",
      authorize(Permission.DOCUMENTS_READ),
      validate(removeCaseDocumentSchema), // reuses same params schema
      controller.getDocumentSignedUrl,
    );

    // Status transition — "status" is a static string, not a param
    router.patch(
      "/:id/status",
      authorize(Permission.CASES_WRITE),
      validate(caseStatusSchema),
      controller.updateCaseStatus,
    );

    // Document upload — uploadSingle BEFORE validate (§4.23 — critical order)
    router.post(
      "/:id/documents",
      authorize(Permission.DOCUMENTS_WRITE),
      uploadSingle("documentFile"),
      validate(uploadCaseDocumentSchema),
      controller.uploadCaseDocument,
    );

    // Document removal
    router.delete(
      "/:id/documents/:documentId",
      authorize(Permission.DOCUMENTS_WRITE),
      validate(removeCaseDocumentSchema),
      controller.removeCaseDocument,
    );

    // ── Nested tasks route — static "tasks" segment BEFORE /:id ───
    //
    // Registered conditionally: only when CaseModule successfully retrieves the
    // TaskController from TaskModule. In production this is always true because
    // app.ts calls TaskModule.getRouter() before CaseModule.getRouter().
    // During unit tests of CaseModule in isolation, taskController may be undefined
    // and the route is simply omitted — no crash.

    if (taskController) {
      router.get(
        "/:caseId/tasks",
        authorize(Permission.TASKS_READ),
        validate(listCaseTasksQuerySchema),
        taskController.listTasksByCase,
      );

      router.post(
        "/tasks",
        authorize(Permission.TASKS_READ),
        validate(listCasesTasksQuerySchema),
        taskController.listTasksByCases,
      );
    }

    // ── Nested payment routes (Sprint 7 — optional) ────────────────────────────
    //
    // Registered conditionally: only when CaseModule successfully retrieved
    // the PaymentController from PaymentModule. In production this is always
    // true because app.ts calls PaymentModule.init() before CaseModule.getRouter().
    if (paymentController) {
      // GET /api/v1/cases/:caseId/payments
      // router.get(
      //   "/:caseId/payments",
      //   authorize(Permission.PAYMENTS_READ),
      //   validate(listByCaseSchema),
      //   paymentController.listPaymentsByCase,
      // );

      router.use("/", PaymentRoutes.createNestedCaseRoutes(paymentController));

      // GET /api/v1/cases/:caseId/financials
      // router.get(
      //   "/:caseId/financials",
      //   authorize(Permission.PAYMENTS_READ),
      //   validate(caseFinancialsParamSchema),
      //   paymentController.getCaseFinancials,
      // );
    }

    // ── Single resource routes ────────────────────────────────────────────────

    router.get(
      "/:id",
      authorize(Permission.CASES_READ),
      validate(caseIdParamSchema),
      controller.getCaseById,
    );

    router.patch(
      "/:id",
      authorize(Permission.CASES_WRITE),
      validate(updateCaseSchema),
      controller.updateCase,
    );

    router.delete(
      "/:id",
      authorize(Permission.CASES_WRITE),
      validate(caseIdParamSchema),
      controller.deleteCase,
    );

    return router;
  }
}
