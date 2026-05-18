import { Router } from "express";
import { protect } from "@/middleware/protect.js";
import { checkSubscription } from "@/middleware/checkSubscription.js";
import { SessionService } from "./session.service.js";
import { SessionController } from "./session.controller.js";
import { SessionRoutes } from "./session.routes.js";
import { Session } from "@/models/session.model.js";
import { Case } from "@/models/case.model.js";
import { CaseModule } from "@/modules/cases/case.module.js";

/**
 * SessionModule — the single composition root for the Court Sessions feature.
 *
 * Dependency graph:
 *   CaseModule.getService()   ← shared singleton, already initialized by app.ts
 *     ↓
 *   SessionService(Session, caseService, Case)
 *     ↓
 *   SessionController(sessionService)
 *     ↓
 *   SessionRoutes.create(controller) → Router
 *
 * INITIALIZATION ORDER IN app.ts (critical — §14 of Sprint 5 Handoff):
 *   app.use('/api/v1/cases',    CaseModule.getRouter());    ← FIRST
 *   app.use('/api/v1/sessions', SessionModule.getRouter()); ← SECOND
 *
 *   CaseModule.getRouter() initializes the CaseService singleton via
 *   CaseModule.getService(). If SessionModule.getRouter() is called before
 *   CaseModule.getRouter(), CaseModule.getService() will construct a new
 *   instance on demand (lazy init) — this is safe because CaseModule._service
 *   uses lazy initialization. However, the order above is still preferred for
 *   clarity and consistency.
 *
 * Why SessionService receives CaseService (not the Case model directly):
 *   SessionService needs to write to Case documents (nextHearingDate, status sync).
 *   All Case writes must go through CaseService to keep Case state management
 *   centralized. SessionService uses the Case model only for read-only existence
 *   checks (validateParentCase). This prevents split ownership of Case state.
 *
 * Usage in app.ts:
 *   import { SessionModule } from './modules/sessions/session.module.js';
 *   app.use('/api/v1/sessions', SessionModule.getRouter());
 */
export class SessionModule {
  static getRouter(): Router {
    // Layer 1 — retrieve the shared CaseService singleton.
    // CaseModule.getService() uses lazy initialization — safe to call here
    // even if called before CaseModule.getRouter() in app.ts.
    const caseService = CaseModule.getService();

    // Layer 2 — instantiate SessionService with its three dependencies:
    //   - Session model (direct Mongoose model for session CRUD)
    //   - CaseService singleton (for Case write operations and internal methods)
    //   - Case model (for read-only parent case validation)
    const sessionService = new SessionService(Session, caseService, Case);

    // Layer 3 — instantiate controller with service dependency
    const controller = new SessionController(sessionService);

    // Layer 4 — create router with all route definitions
    const sessionRouter = SessionRoutes.create(controller);

    // Wrap with auth and subscription guards — every session route requires
    // an authenticated user with an active subscription.
    const guardedRouter = Router();
    guardedRouter.use(protect, checkSubscription);
    guardedRouter.use("/", sessionRouter);

    return guardedRouter;
  }
}
