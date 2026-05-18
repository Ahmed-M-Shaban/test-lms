/**
 * task.module.ts
 *
 * Composition root for the Task Management feature.
 *
 * ── INITIALIZATION ORDER IN app.ts (§4.29 — critical) ────────────────────────
 *
 *   app.use('/api/v1/tasks',    TaskModule.getRouter());         // 1st — MUST be first
 *   app.use('/api/v1/cases',    CaseModule.getRouter());    // 2nd
 *   app.use('/api/v1/sessions', SessionModule.getRouter()); // 3rd
 *
 * TaskModule.getRouter() MUST be called before CaseModule.getRouter() because:
 *   CaseModule.getRouter() calls TaskModule.getService() to wire up the nested
 *   GET /cases/:caseId/tasks route. getService() throws until getRouter() runs.
 *
 * TaskModule.getRouter() itself calls CaseModule.getService() — safe because
 * CaseModule uses lazy initialization (no prior getRouter() call required).
 *
 * ── DEPENDENCY GRAPH ──────────────────────────────────────────────────────────
 *
 *   CaseModule.getService()   ← shared singleton (lazy-init, already exists or created here)
 *     ↓
 *   TaskService(Task, User, caseService)
 *     ↓
 *   TaskController(taskService)
 *     ↓
 *   TaskRoutes.create(controller) → Router
 *
 * ── SINGLETON PATTERN ─────────────────────────────────────────────────────────
 *
 * getService() throws if called before getRouter(). This is a deliberate hard fail:
 * if CaseModule.getRouter() is called before TaskModule.getRouter() in app.ts,
 * the startup error message makes the misconfiguration immediately obvious.
 */

import { Router } from "express";
import { protect } from "@/middleware/protect.js";
import { checkSubscription } from "@/middleware/checkSubscription.js";
import { TaskService } from "./task.service.js";
import { TaskController } from "./task.controller.js";
import { TaskRoutes } from "./task.routes.js";
import { Task } from "@/models/task.model.js";
import { User } from "@/models/User.model.js";
// CaseModule is imported for its shared CaseService singleton.
// See case.module.ts for the circular-import safety explanation.
import { CaseModule } from "@/modules/cases/case.module.js";

export class TaskModule {
  // Lazy singleton — set by getRouter(), read by getService()
  private static _service: TaskService | null = null;

  /**
   * Returns the shared TaskService instance.
   *
   * Throws an explicit error if called before getRouter(). This surfaces
   * app.ts mount-order mistakes immediately at startup rather than
   * producing a cryptic runtime failure inside a request handler.
   *
   * Called by:
   *   - CaseModule.getRouter() — to build TaskController for nested /:caseId/tasks
   */
  static getService(): TaskService {
    if (!TaskModule._service) {
      throw new Error(
        "[TaskModule] getService() called before getRouter(). " +
          "Ensure TaskModule.getRouter() is called BEFORE CaseModule.getRouter() in app.ts. " +
          "Required mount order: TaskModule.getRouter() → CaseModule.getRouter() → SessionModule.getRouter()",
      );
    }
    return TaskModule._service;
  }

  /**
   * Initializes the Task module and returns a ready-to-mount Express router.
   *
   * This is the single composition root — the only place where TaskService
   * and TaskController are instantiated. No other file should import or
   * construct these classes directly.
   *
   * @returns Guarded Express router mounted at /api/v1/tasks
   */
  static getRouter(): Router {
    // Layer 1: Get the shared CaseService singleton (lazy-init safe)
    const caseService = CaseModule.getService();

    // Layer 2: Instantiate TaskService with its three dependencies
    TaskModule._service = new TaskService(Task, User, caseService);

    // Layer 3: Instantiate controller with service dependency
    const controller = new TaskController(TaskModule._service);

    // Layer 4: Create router with all route definitions
    const taskRouter = TaskRoutes.create(controller);

    // Wrap with auth and subscription guards — every task route requires
    // an authenticated user with an active subscription.
    const guardedRouter = Router();
    guardedRouter.use(protect, checkSubscription);
    guardedRouter.use("/", taskRouter);

    return guardedRouter;
  }
}
