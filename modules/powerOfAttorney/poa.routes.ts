import { Router } from "express";
import type { PoaController } from "./poa.controller.js";
import { authorize } from "@/middleware/authorize.js";
import { validate } from "@/middleware/validate.js";
import { uploadSingle } from "@/middleware/upload.js";
import { Permission } from "@/enums/index.js";
import {
  createPoaSchema,
  updatePoaSchema,
  togglePoaStatusSchema,
  poaIdParamSchema,
} from "./poa.schemas.js";

/**
 * PoaRouter factory — receives an already-instantiated controller.
 *
 * Middleware chain per route:
 *   [protect, checkSubscription] applied at mount time in PoaModule
 *   then per-route: authorize(Permission.X) → [uploadSingle?] → validate(schema) → controller
 *
 * Architecture rule §4.20 — CRITICAL MIDDLEWARE ORDER:
 *   uploadSingle('documentFile') MUST come BEFORE validate(schema) on multipart routes.
 *   Express's JSON parser does not process multipart/form-data. If validate() runs
 *   first, req.body is {} and every Zod field validation fails spuriously.
 *
 * Route ordering rule:
 *   /:id/status (static sub-path) is registered BEFORE /:id (dynamic) so Express
 *   does not try to parse "status" as a MongoDB ObjectId param.
 */
export class PoaRoutes {
  static create(controller: PoaController): Router {
    const router = Router();

    // ── Collection routes ─────────────────────────────────────────────────────
    router.get("/", authorize(Permission.POA_READ), controller.listPoas);

    // uploadSingle BEFORE validate — §4.20
    router.post(
      "/",
      authorize(Permission.POA_WRITE),
      uploadSingle("documentFile"),
      validate(createPoaSchema),
      controller.createPoa,
    );

    // ── Status route (static segment — BEFORE /:id) ───────────────────────────
    router.patch(
      "/:id/status",
      authorize(Permission.POA_WRITE),
      validate(togglePoaStatusSchema),
      controller.togglePoaStatus,
    );

    // ── Single resource routes ────────────────────────────────────────────────
    router.get(
      "/:id",
      authorize(Permission.POA_READ),
      validate(poaIdParamSchema),
      controller.getPoaById,
    );

    // uploadSingle BEFORE validate — §4.20 (document replacement on update)
    router.patch(
      "/:id",
      authorize(Permission.POA_WRITE),
      uploadSingle("documentFile"),
      validate(updatePoaSchema),
      controller.updatePoa,
    );

    router.delete(
      "/:id",
      authorize(Permission.POA_WRITE),
      validate(poaIdParamSchema),
      controller.deletePoa,
    );

    return router;
  }
}
