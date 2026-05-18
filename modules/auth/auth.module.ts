import type { Router } from "express";
import { User } from "@/models/User.model.js";
import { Tenant } from "@/models/Tenant.model.js";
import { SuperAdmin } from "@/models/SuperAdmin.model.js";
import { AuthService } from "./auth.service.js";
import { AuthController } from "./auth.controller.js";
import { AuthRouter } from "./auth.routes.js";

/**
 * AuthModule — the single composition root for the auth feature.
 *
 * Responsibility: construct the full dependency graph and return a
 * ready-to-mount Express router. Nothing outside this file needs to know
 * how AuthService or AuthController are constructed.
 *
 * Usage in app.ts:
 *   app.use('/api/v1/auth', AuthModule.getRouter());
 *
 * Adding a new sprint's module follows the exact same pattern:
 *   app.use('/api/v1/cases', CaseModule.getRouter());
 */
export class AuthModule {
  static getRouter(): Router {
    // Layer 1 — data access (Mongoose models, injected as Model<T>)
    const service = new AuthService(User, Tenant, SuperAdmin);

    // Layer 2 — business logic controller receives the service
    const controller = new AuthController(service);

    // Layer 3 — router receives the controller and returns a configured Router
    return AuthRouter.create(controller);
  }
}
