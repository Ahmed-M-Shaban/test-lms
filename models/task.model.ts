/**
 * task.model.ts
 *
 * Tenant-scoped collection. Represents an administrative work item — either
 * linked to a specific Case or standalone (firm-wide).
 *
 * State machine (enforced in task.service.ts — not here):
 *   PENDING    → IN_PROGRESS,CANCELLED
 *   IN_PROGRESS → PENDING, COMPLETED, CANCELLED
 *   COMPLETED  → (terminal — immutable work record)
 *   CANCELLED  → (terminal — soft-delete IS allowed)
 *
 * Attachment notes:
 *   _id: true on TaskAttachmentSchema allows individual attachments to be
 *   targeted by _id in $pull queries (DELETE /tasks/:id/attachments/:attachmentId).
 */

import { Schema, model } from "mongoose";
import type { Document, Types } from "mongoose";
import { TaskStatus } from "../enums/task-status.enum.js";
import { TaskPriority } from "../enums/task-priority.enum.js";
import { TaskType } from "../enums/task-type.enum.js";
import { StorageProvider } from "../enums/storage-provider.enum.js";

// ── Attachment sub-document interface ─────────────────────────────────────────

/**
 * ITaskAttachment — three-field storage pattern (§4.19 / TD-21 canonical pattern).
 *
 * storageKey, storageExt, storageProvider are NEVER returned to the client.
 * The service layer strips them and generates a transient signedUrl per request.
 */
export interface ITaskAttachment {
  _id: Types.ObjectId;
  name: string;
  storageKey: string;
  storageExt: string; // e.g. 'pdf', 'jpeg' — from uploadResult, never from body
  storageProvider: StorageProvider;
  uploadedBy: Types.ObjectId;
  uploadedAt: Date;
}

// ── Main document interface ───────────────────────────────────────────────────

export interface ITask extends Document {
  tenant: Types.ObjectId;

  /**
   * case — optional reference to a parent Case.
   * null = standalone task (firm-wide administrative item).
   * When present, the case must exist, belong to the tenant, and not be archived.
   * IMMUTABLE after creation (same pattern as Session.case).
   */
  case: Types.ObjectId | null;

  title: string;
  description: string;
  taskType: TaskType; // IMMUTABLE after creation (see updateTaskSchema)

  assignedTo: Types.ObjectId; // the user responsible for completing the task
  assignedBy: Types.ObjectId; // always set from req.user._id — never from body (§4.34)

  status: TaskStatus;
  priority: TaskPriority;

  dueDate: Date | null;

  /**
   * completedAt — set automatically by TaskService.transitionStatus()
   * when transitioning TO TaskStatus.Completed. Never accepted from the request body.
   */
  completedAt: Date | null;

  attachments: ITaskAttachment[];

  /**
   * notes — append-only audit log of status transitions and free-text remarks.
   * TaskService.transitionStatus() prepends a timestamped entry:
   *   "[2025-11-15 14:30 Cairo — pending → in_progress] <dto.notes>"
   */
  notes: string;

  createdBy: Types.ObjectId; // always set from req.user._id — never from body

  // ── Soft-delete (§4.21) ───────────────────────────────────────────────────
  isDeleted: boolean;
  deletedAt: Date | null;

  createdAt: Date;
  updatedAt: Date;
}

// ── Attachment sub-schema ─────────────────────────────────────────────────────

const TaskAttachmentSchema = new Schema<ITaskAttachment>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    // ── Three-field storage pattern ──────────────────────────
    storageKey: {
      type: String,
      required: true,
    },
    storageExt: {
      type: String,
      required: true,
    },
    storageProvider: {
      type: String,
      enum: Object.values(StorageProvider),
      required: true,
    },
    // ─────────────────────────────────────────────────────────────────────────
    uploadedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    uploadedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    // _id: true (default) — REQUIRED so individual attachments can be targeted
    // by _id in $pull queries for DELETE /tasks/:id/attachments/:attachmentId
    _id: true,
  },
);

// ── Main schema ───────────────────────────────────────────────────────────────

const TaskSchema = new Schema<ITask>(
  {
    // ARCHITECTURE RULE: every tenant-scoped model requires this field + index
    tenant: {
      type: Schema.Types.ObjectId,
      ref: "Tenant",
      required: true,
      index: true,
    },

    // null = standalone task; ObjectId = case-linked task
    case: {
      type: Schema.Types.ObjectId,
      ref: "Case",
      default: null,
    },

    title: {
      type: String,
      required: true,
      trim: true,
    },
    description: {
      type: String,
      trim: true,
    },
    taskType: {
      type: String,
      enum: Object.values(TaskType),
      required: true,
      // Immutability enforced at the service layer (stripped from updateTaskSchema).
    },

    assignedTo: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    assignedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      // Always set from req.user._id in service layer. Never from request body. (§4.34)
    },

    status: {
      type: String,
      enum: Object.values(TaskStatus),
      default: TaskStatus.PENDING,
    },
    priority: {
      type: String,
      enum: Object.values(TaskPriority),
      default: TaskPriority.MEDIUM,
    },

    dueDate: { type: Date, default: null },
    completedAt: { type: Date, default: null }, // set only by transitionStatus()

    attachments: {
      type: [TaskAttachmentSchema],
      default: [],
    },

    notes: { type: String, default: "" },

    createdBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      // Always set from req.user._id in service layer. Never from request body. (§4.34)
    },

    // ── Soft-delete (§4.21) ─────────────────────────────────────────────────
    isDeleted: { type: Boolean, default: false },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

// ── Soft-delete hook ──────────────────────────────────────────────────────────
//
// INTENTIONAL SCOPING: literal 'find' ONLY — NOT /^find/ (§4.12 architecture rule).
//
//   Model.find()      → filtered  (list / overdue queries hide deleted tasks)
//   Model.findById()  → NOT filtered (audit access — firm_admin can inspect deleted tasks)
//   Model.findOne()   → NOT filtered (targeted service lookups)
//
// Service methods using findOne() that need to exclude deleted records must add
// `isDeleted: false` to their own query filter explicitly.

TaskSchema.pre("find", function () {
  const conditions = this.getQuery();
  if (conditions["isDeleted"] === undefined) {
    this.where({ isDeleted: false });
  }
});

// ── Indexes ───────────────────────────────────────────────────────────────────

// Primary: most list queries filter by assignedTo + status (lawyer's task board)
TaskSchema.index({ tenant: 1, assignedTo: 1, status: 1 });

// Case-linked tasks — used by the nested GET /cases/:caseId/tasks endpoint
TaskSchema.index({ tenant: 1, case: 1 });

// Overdue tasks query: ?overdue=true → { dueDate: { $lt: now }, status: { $nin: [...] } }
TaskSchema.index({ tenant: 1, dueDate: 1, status: 1 });

// Priority board — high/urgent tasks needing attention
TaskSchema.index({ tenant: 1, priority: 1, status: 1 });

// Soft-delete sweep support
TaskSchema.index({ tenant: 1, isDeleted: 1 });

export const Task = model<ITask>("Task", TaskSchema);
