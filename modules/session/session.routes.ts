import { Router } from "express";
import type { SessionController } from "./session.controller.js";
import { authorize } from "@/middleware/authorize.js";
import { validate } from "@/middleware/validate.js";
import { Permission } from "@/enums/index.js";
import {
  createSessionSchema,
  updateSessionSchema,
  recordOutcomeSchema,
  sessionQuerySchema,
  calendarDailySchema,
  calendarWeeklySchema,
  sessionIdParamSchema,
} from "./session.schemas.js";

/**
 * SessionRoutes factory — receives an already-instantiated controller.
 *
 * [protect, checkSubscription] applied at module level in SessionModule.
 * Per-route chain: authorize(Permission.X) → validate(schema) → controller
 *
 * ── CRITICAL ROUTE ORDERING (§4.27 architecture rule) ────────────────────────
 *
 * Static segments must be registered BEFORE dynamic params, otherwise Express
 * will attempt to resolve the static string as a MongoDB ObjectId.
 *
 * Violation example (WRONG):
 *   router.get('/:id', ...)           ← registered first
 *   router.get('/calendar/daily', ...) ← Express never reaches this;
 *                                        "calendar" is parsed as :id → ObjectId cast fails
 *
 * Correct order applied here:
 *   1. GET  /calendar/daily   ← static nested path — FIRST
 *   2. GET  /calendar/weekly  ← static nested path — SECOND
 *   3. GET  /                 ← collection
 *   4. POST /                 ← collection
 *   5. PATCH /:id/outcome     ← static sub-path on param — before plain PATCH /:id
 *   6. GET  /:id              ← dynamic param
 *   7. PATCH /:id             ← dynamic param
 *   8. DELETE /:id            ← dynamic param
 */
export class SessionRoutes {
  static create(controller: SessionController): Router {
    const router = Router();

    // ── Static calendar routes — MUST come before any /:id routes ─────────────

    // GET /api/v1/sessions/calendar/daily?date=2025-03-10
    router.get(
      "/calendar/daily",
      authorize(Permission.SESSIONS_READ),
      validate(calendarDailySchema),
      controller.getCalendarDay,
    );

    // GET /api/v1/sessions/calendar/weekly?date=2025-03-10
    router.get(
      "/calendar/weekly",
      authorize(Permission.SESSIONS_READ),
      validate(calendarWeeklySchema),
      controller.getCalendarWeek,
    );

    // ── Collection routes ─────────────────────────────────────────────────────

    // GET /api/v1/sessions
    router.get(
      "/",
      authorize(Permission.SESSIONS_READ),
      validate(sessionQuerySchema),
      controller.getSessions,
    );

    // POST /api/v1/sessions
    router.post(
      "/",
      authorize(Permission.SESSIONS_WRITE),
      validate(createSessionSchema),
      controller.createSession,
    );

    // ── Static sub-paths on /:id — BEFORE plain /:id routes ──────────────────

    // PATCH /api/v1/sessions/:id/outcome
    // "outcome" is a static string — must be registered before PATCH /:id or
    // Express would never distinguish it from a general PATCH on the resource.
    router.patch(
      "/:id/outcome",
      authorize(Permission.SESSIONS_WRITE),
      validate(recordOutcomeSchema),
      controller.recordOutcome,
    );

    // ── Single resource routes ────────────────────────────────────────────────

    // GET /api/v1/sessions/:id
    router.get(
      "/:id",
      authorize(Permission.SESSIONS_READ),
      validate(sessionIdParamSchema),
      controller.getSessionById,
    );

    // PATCH /api/v1/sessions/:id  (non-status fields only)
    router.patch(
      "/:id",
      authorize(Permission.SESSIONS_WRITE),
      validate(updateSessionSchema),
      controller.updateSession,
    );

    // DELETE /api/v1/sessions/:id
    router.delete(
      "/:id",
      authorize(Permission.SESSIONS_WRITE),
      validate(sessionIdParamSchema),
      controller.deleteSession,
    );

    return router;
  }
}
