import { Router } from "express";
import type { UserController } from "./user.controller.js";
import { requireFirmAdmin } from "@/middleware/requireFirmAdmin.js";
import { validate } from "@/middleware/validate.js";
import {
  listUsersSchema,
  userParamsSchema,
  inviteUserSchema,
  updateUserSchema,
  updateUserStatusSchema,
  updateMeSchema,
} from "./user.schema.js";

/**
 * UserRoutes factory — receives an already-instantiated controller.
 *
 * Middleware chain legend:
 *   protect            → validates JWT cookie, attaches req.user
 *   checkSubscription  → blocks expired/suspended/cancelled tenants
 *   requireFirmAdmin   → blocks lawyers and secretaries (role gate)
 *   validate(schema)   → Zod input validation (422 on failure)
 *
 * Route groups:
 *   Self-service (/me)   → protect + checkSubscription — any authenticated tenant user
 *   Admin routes (rest)  → protect + checkSubscription + requireFirmAdmin
 *
 * NOTE: /me routes must be registered BEFORE /:id routes to prevent Express
 * from treating "me" as an ObjectId param and passing it to getUserById.
 */
export class UserRoutes {
  static create(controller: UserController): Router {
    const router = Router();

    // ── Self-service (any authenticated tenant user) ───────────────────────────
    // IMPORTANT: these must come before /:id to avoid "me" being parsed as an ID
    router.get("/me", controller.getMe);
    router.patch("/me", validate(updateMeSchema), controller.updateMe);

    // ── FirmAdmin-only routes ─────────────────────────────────────────────────
    router.get(
      "/",
      requireFirmAdmin,
      validate(listUsersSchema),
      controller.listUsers,
    );

    router.post(
      "/invite",
      requireFirmAdmin,
      validate(inviteUserSchema),
      controller.inviteUser,
    );

    router.get(
      "/:id",
      requireFirmAdmin,
      validate(userParamsSchema),
      controller.getUserById,
    );

    router.patch(
      "/:id/status",
      requireFirmAdmin,
      validate(updateUserStatusSchema),
      controller.updateUserStatus,
    );

    router.patch(
      "/:id",
      requireFirmAdmin,
      validate(updateUserSchema),
      controller.updateUser,
    );

    router.delete(
      "/:id",
      requireFirmAdmin,
      validate(userParamsSchema),
      controller.deleteUser,
    );

    return router;
  }
}
