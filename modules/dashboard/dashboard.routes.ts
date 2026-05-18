import { Router } from "express";
import { authorize } from "@/middleware/authorize.js";
import { validate } from "@/middleware/validate.js";
import { Permission } from "@/enums/index.js";
import type { DashboardController } from "./dashboard.controller.js";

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
export class DashboardRoutes {
  static create(controller: DashboardController): Router {
    const router = Router();

    // ── stats route ─────────────────────────────────────────────────────
    router.get(
      "/stats",
      authorize(),
      // Permission.CASES_READ,
      // Permission.CLIENTS_READ,
      // Permission.PAYMENTS_READ,
      // Permission.SESSIONS_READ,
      // Permission.TASKS_READ,
      controller.tenantDashboardStats,
    );

    // ── sessions route ─────────────────────────────────────────────────────
    router.get(
      "/sessions",
      authorize(Permission.SESSIONS_READ),
      controller.tenantDashboardUpcomingSessions,
    );

    // ── tasks route ─────────────────────────────────────────────────────
    router.get(
      "/tasks",
      authorize(Permission.TASKS_READ),
      controller.tenantDashboardOverdueTasks,
    );

    // ── activity route ─────────────────────────────────────────────────────
    // router.get(
    //   "/activity",
    //   authorize(
    //     Permission.
    //   ),
    //   controller.,
    // );

    // ── financials route ─────────────────────────────────────────────────────
    router.get(
      "/financials",
      authorize(Permission.PAYMENTS_READ),
      controller.tenantDashboardFinancials,
    );

    return router;
  }
}
