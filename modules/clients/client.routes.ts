import { Router } from "express";
import type { ClientController } from "./client.controller.js";
import { authorize } from "@/middleware/authorize.js";
import { validate } from "@/middleware/validate.js";
import { Permission } from "@/enums/index.js";
import {
  createClientSchema,
  updateClientSchema,
  toggleClientStatusSchema,
  clientIdParamSchema,
  clientPoaParamSchema,
  clientCasesSchema,
} from "./client.schemas.js";
import { caseQuerySchema } from "@/modules/cases/case.schemas.js";

/**
 * ClientRouter factory — receives an already-instantiated controller.
 *
 * Middleware chain per route:
 *   [protect, checkSubscription] applied at mount time in app.ts
 *   then: authorize(Permission.X) → validate(schema) → controller
 *
 * Route ordering rule (§4, Rule 4.8 / §9 project memory):
 *   Static path segments MUST be registered before dynamic /:id params.
 *   - No /me-style static routes exist here, but the nested /:clientId/poas
 *     route MUST come after static paths and BEFORE /:id to prevent Express
 *     matching "poas" as a param value on GET /:id.
 */
export class ClientRoutes {
  static create(controller: ClientController): Router {
    const router = Router();

    // ── Collection routes ─────────────────────────────────────────────────────
    router.get("/", authorize(Permission.CLIENTS_READ), controller.listClients);

    router.post(
      "/",
      authorize(Permission.CLIENTS_WRITE),
      validate(createClientSchema),
      controller.createClient,
    );

    // ── Nested route: POAs by client ──────────────────────────────────────────
    // Registered BEFORE /:id so Express does not treat a clientId as a plain :id param.
    router.get(
      "/:clientId/poas",
      authorize(Permission.POA_READ),
      validate(clientPoaParamSchema),
      controller.getPoasByClient,
    );

    // GET /clients/:clientId/cases
    router.get(
      "/:clientId/cases",
      authorize(Permission.CASES_READ),
      validate(clientCasesSchema),
      controller.getCasesByClient,
    );

    // ── Single resource routes ────────────────────────────────────────────────
    router.get(
      "/:id",
      authorize(Permission.CLIENTS_READ),
      validate(clientIdParamSchema),
      controller.getClientById,
    );

    router.patch(
      "/:id/status",
      authorize(Permission.CLIENTS_WRITE),
      validate(toggleClientStatusSchema),
      controller.toggleClientStatus,
    );

    router.patch(
      "/:id",
      authorize(Permission.CLIENTS_WRITE),
      validate(updateClientSchema),
      controller.updateClient,
    );

    router.delete(
      "/:id",
      authorize(Permission.CLIENTS_WRITE),
      validate(clientIdParamSchema),
      controller.deleteClient,
    );

    return router;
  }
}
