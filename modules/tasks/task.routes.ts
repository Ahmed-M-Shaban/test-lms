/**
 * task.routes.ts
 *
 * Route factory — receives an already-instantiated controller.
 * [protect, checkSubscription] applied at module level in TaskModule.
 *
 * ── CRITICAL ROUTE ORDERING ────────────────────────
 *
 * Static segments MUST be registered BEFORE dynamic params:
 *
 *   1. GET  /                            — collection list
 *   2. POST /                            — collection create
 *   3. GET  /:id                         — single resource
 *   4. PATCH /:id/status                 ← static "status" BEFORE plain PATCH /:id
 *   5. PATCH /:id                        — update non-status fields
 *   6. DELETE /:id                       — soft-delete
 *   7. POST /:id/attachments             ← static "attachments" BEFORE /:id/anything
 *   8. DELETE /:id/attachments/:attachmentId
 */

import { Router } from "express";
import type { TaskController } from "./task.controller.js";
import { authorize } from "@/middleware/authorize.js";
import { validate } from "@/middleware/validate.js";
import { uploadSingle } from "@/middleware/upload.js";
import { Permission } from "@/enums/index.js";
import {
  createTaskSchema,
  updateTaskSchema,
  transitionTaskStatusSchema,
  listTasksQuerySchema,
  uploadAttachmentSchema,
  taskIdParamSchema,
  taskAttachmentParamSchema,
} from "./task.schemas.js";

export class TaskRoutes {
  static create(controller: TaskController): Router {
    const router = Router();

    // ── Collection routes ─────────────────────────────────────────────────────

    router.get(
      "/",
      authorize(Permission.TASKS_READ),
      validate(listTasksQuerySchema),
      controller.listTasks,
    );

    router.post(
      "/",
      authorize(Permission.TASKS_WRITE),
      validate(createTaskSchema),
      controller.createTask,
    );

    // ── Static sub-paths on /:id — BEFORE plain /:id routes ──────────────────

    // PATCH /:id/status — "status" is a static string.
    // MUST be before PATCH /:id or Express would route /status to the update handler.
    router.patch(
      "/:id/status",
      authorize(Permission.TASKS_WRITE),
      validate(transitionTaskStatusSchema),
      controller.transitionStatus,
    );

    // POST /:id/attachments — uploadSingle BEFORE validate
    // multer must parse multipart/form-data first so req.body is populated for Zod.
    router.post(
      "/:id/attachments",
      authorize(Permission.TASKS_WRITE),
      uploadSingle("attachmentFile"),
      validate(uploadAttachmentSchema),
      controller.addAttachment,
    );

    // DELETE /:id/attachments/:attachmentId
    router.delete(
      "/:id/attachments/:attachmentId",
      authorize(Permission.TASKS_WRITE),
      validate(taskAttachmentParamSchema),
      controller.deleteAttachment,
    );

    // ── Single resource routes ────────────────────────────────────────────────

    router.get(
      "/:id",
      authorize(Permission.TASKS_READ),
      validate(taskIdParamSchema),
      controller.getTaskById,
    );

    router.patch(
      "/:id",
      authorize(Permission.TASKS_WRITE),
      validate(updateTaskSchema),
      controller.updateTask,
    );

    router.delete(
      "/:id",
      authorize(Permission.TASKS_WRITE),
      validate(taskIdParamSchema),
      controller.softDeleteTask,
    );

    return router;
  }
}
