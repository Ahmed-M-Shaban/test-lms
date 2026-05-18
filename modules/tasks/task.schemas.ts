import { z } from "zod";
import { TaskType } from "../../enums/task-type.enum.js";
import { TaskStatus } from "../../enums/task-status.enum.js";
import { TaskPriority } from "../../enums/task-priority.enum.js";

// ── Reusable helpers ──────────────────────────────────────────────────────────

/** 24-character hex MongoDB ObjectId string */
const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid ObjectId format");

/**
 * taskBodyBase — the foundation for both create and update schemas.
 *
 * MUST remain a plain z.object() with no effects applied.
 * Applying .superRefine() or .transform() here would produce a ZodEffects
 * result, which has no .partial() method — causing the TD-18 crash.
 */
const taskBodyBase = z.object({
  title: z
    .string({ error: () => "Task title is required" })
    .trim()
    .min(2, "العنوان يجب أن يتكون من حرفين على الأقل")
    .max(200, "العنوان يجب أن لا يتجاوز 200 حرف"),

  description: z
    .string()
    .trim()
    .max(2000, "الوصف يجب أن لا يتجاوز 2000 حرف")
    .optional(),

  taskType: z.enum(TaskType, {
    message: "نوع المهمة غير صالح",
  }),

  assignedTo: objectId,

  priority: z
    .enum(TaskPriority, {
      message: "أولوية المهمة غير صالحة",
    })
    .default(TaskPriority.MEDIUM),

  dueDate: z.coerce.date().nullable().optional(),

  /**
   * case — optional link to a parent Case.
   * null  = standalone task.
   * The service validates the case exists, belongs to tenant, and is not archived.
   * IMMUTABLE after creation — omitted from updateTaskSchema.
   */
  case: objectId.nullable().optional(),

  notes: z
    .string()
    .trim()
    .max(5000, "الملاحظات يجب أن لا تتجاوز 5000 حرف")
    .optional(),
});

// ── Create Task ───────────────────────────────────────────────────────────────

/**
 * createTaskSchema — title, taskType, and assignedTo are required (no .partial()).
 * case, description, priority, dueDate, and notes are optional.
 *
 * Fields intentionally ABSENT (set by service from req.user._id):
 *   assignedBy, createdBy, completedAt, status, tenant
 */
export const createTaskSchema = z.object({
  body: taskBodyBase,
});

// ── Update Task ───────────────────────────────────────────────────────────────

/**
 * updateTaskSchema — all fields optional. Two fields omitted entirely:
 *   case     — immutable after creation (cannot reassign task to different case)
 *   taskType — immutable after creation (changing type breaks audit trail — OD-10)
 *
 * Status changes go through the dedicated PATCH /:id/status endpoint.
 */
export const updateTaskSchema = z.object({
  params: z.object({ id: objectId }),
  body: taskBodyBase
    .omit({ case: true, taskType: true })
    .partial()
    .refine((data) => Object.keys(data).length > 0, {
      message: "يجب تقديم حقل واحد على الأقل للتحديث",
    }),
});

// ── Status Transition ─────────────────────────────────────────────────────────

/**
 * transitionTaskStatusSchema — drives the task state machine.
 *
 * notes (optional): appended to task.notes with a Cairo-timezone timestamp prefix.
 *   Format: "[2025-11-15 14:30 — pending → in_progress] <notes text>"
 *
 * completedAt is NEVER accepted from the body — it is set automatically by the
 * service when transitioning TO TaskStatus.Completed.
 */
export const transitionTaskStatusSchema = z.object({
  params: z.object({ id: objectId }),
  body: z.object({
    status: z.enum(TaskStatus, {
      message:
        "حالة المهمة غير صالحة. القيم المقبولة: pending, in_progress, completed, cancelled",
    }),
    notes: z
      .string()
      .trim()
      .max(2000, "الملاحظات يجب أن لا تتجاوز 2000 حرف")
      .optional(),
  }),
});

// ── List / Filter Query ───────────────────────────────────────────────────────

/**
 * listTasksQuerySchema — all params optional.
 *
 * overdue=true: applies { dueDate: { $lt: now }, status: { $nin: [completed, cancelled] } }
 * Can be combined with other filters (e.g. ?overdue=true&assignedTo=<id>).
 * Supported by the { tenant, dueDate, status } compound index.
 */
export const listTasksQuerySchema = z.object({
  query: z.object({
    page: z.coerce.number().int().positive().default(1),
    limit: z.coerce.number().int().positive().max(100).default(20),
    case: objectId.optional(),
    assignedTo: objectId.optional(),
    assignedBy: objectId.optional(),
    status: z.enum(TaskStatus).optional(),
    priority: z.enum(TaskPriority).optional(),
    taskType: z.enum(TaskType).optional(),
    /**
     * ?overdue=true — filters tasks past their dueDate that are not yet terminal.
     * Arrives as a query string so we coerce the 'true'/'false' string to boolean.
     */
    overdue: z
      .enum(["true", "false"])
      .transform((v) => v === "true")
      .optional(),
  }),
});

// ── Nested Case Tasks Query ───────────────────────────────────────────────────

/**
 * listCaseTasksQuerySchema — simpler version for GET /cases/:caseId/tasks.
 * case is taken from the route param — not needed in query.
 */
export const listCaseTasksQuerySchema = z.object({
  params: z.object({ caseId: objectId }),
  query: z.object({
    page: z.coerce.number().int().positive().default(1),
    limit: z.coerce.number().int().positive().max(100).default(20),
    status: z.enum(TaskStatus).optional(),
  }),
});
export const listCasesTasksQuerySchema = z.object({
  body: z.object({
    caseIds: z.array(objectId).min(1),
  }),
  query: z.object({
    page: z.coerce.number().int().positive().default(1),
    limit: z.coerce.number().int().positive().max(100).default(20),
    status: z.enum(TaskStatus).optional(),
  }),
});

// ── Attachment Upload ─────────────────────────────────────────────────────────

/**
 * uploadAttachmentSchema — validates body fields only.
 *
 * The file itself arrives via req.file from uploadSingle('attachmentFile').
 * storageExt MUST come from uploadResult — never from body.
 * uploadSingle must run BEFORE validate() on this route.
 */
export const uploadAttachmentSchema = z.object({
  params: z.object({ id: objectId }),
  body: z.object({
    attachmentName: z
      .string({ error: () => "اسم المرفق مطلوب" })
      .trim()
      .min(1, "اسم المرفق مطلوب")
      .max(200, "اسم المرفق يجب أن لا يتجاوز 200 حرف"),
  }),
});

// ── Param-only Schemas ────────────────────────────────────────────────────────

export const taskIdParamSchema = z.object({
  params: z.object({ id: objectId }),
});

export const taskAttachmentParamSchema = z.object({
  params: z.object({
    id: objectId,
    attachmentId: objectId,
  }),
});

// ── Inferred Types ────────────────────────────────────────────────────────────

export type CreateTaskDto = z.infer<typeof createTaskSchema>["body"];
export type UpdateTaskDto = z.infer<typeof updateTaskSchema>["body"];
export type TransitionTaskStatusDto = z.infer<
  typeof transitionTaskStatusSchema
>["body"];
export type ListTasksQueryDto = z.infer<typeof listTasksQuerySchema>["query"];
export type ListCaseTasksQueryDto = z.infer<
  typeof listCaseTasksQuerySchema
>["query"];
export type UploadAttachmentDto = z.infer<
  typeof uploadAttachmentSchema
>["body"];
