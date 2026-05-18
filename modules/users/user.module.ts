import { Router } from "express";
import { UserService } from "./user.service.js";
import { UserController } from "./user.controller.js";
import { UserRoutes } from "./user.routes.js";
import { User } from "@/models/User.model.js";
import { protect } from "@/middleware/protect.js";
import { checkSubscription } from "@/middleware/checkSubscription.js";

/**
 * UserModule — the single composition root for the User Management feature.
 *
 * Responsibility: construct the full dependency graph and return a
 * ready-to-mount Express router. Nothing outside this file needs to know
 * how UserService or UserController are constructed.
 *
 * Usage in app.ts:
 *   import { UserModule } from './modules/users/user.module.js';
 *   app.use('/api/v1/users', UserModule.getRouter());
 *
 * Dependency graph:
 *   UserService (no constructor deps — uses Mongoose models directly)
 *     → UserController(userService)
 *       → UserRoutes.create(userController)  → Router
 */
export class UserModule {
  static getRouter(): Router {
    // Layer 1 — data access (Mongoose models, injected as Model<T>)
    const service = new UserService(User);

    // Layer 2 — business logic controller receives the service
    const controller = new UserController(service);

    // Layer 3 — router receives the controller and returns a configured Router
    const userRouter = UserRoutes.create(controller);

    // Wrap with base guards — all user routes require authentication + active subscription
    // ── Shared base guards ────────────────────────────────────────────────────
    // Applied to every user route — no user route is fully public
    const guardedRouter = Router();
    guardedRouter.use(protect, checkSubscription);
    guardedRouter.use("/", userRouter);

    return guardedRouter;
  }
}
