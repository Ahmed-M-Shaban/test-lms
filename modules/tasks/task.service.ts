import type { Request } from "express";
import type { Model } from "mongoose";
import { format } from "date-fns";
import { toZonedTime } from "date-fns-tz";

import type { ITask, ITaskAttachment } from "@/models/task.model.js";
import type { IUser } from "@/models/User.model.js";
import type { CaseService } from "@/modules/cases/case.service.js";
import { AppError } from "@/utils/AppError.js";
import { HTTPSTATUS } from "@/config/http.js";
import { ErrorCode } from "@/enums/error-code.js";
import { TaskStatus } from "@/enums/task-status.enum.js";
import { CaseStatus } from "@/enums/case-status.enum.js";
import { StorageProvider } from "@/enums/storage-provider.enum.js";
import { getTenantFilter } from "@/middleware/enforceTenant.js";
import { getActiveProvider, getProvider } from "@/storage/index.js";
import type {
  CreateTaskDto,
  UpdateTaskDto,
  TransitionTaskStatusDto,
  ListTasksQueryDto,
  ListCaseTasksQueryDto,
  UploadAttachmentDto,
} from "./task.schemas.js";
import { notifyTaskAssigned } from "@/utils/whatsapp.js";
import { Tenant } from "@/models/Tenant.model.js";
import { Case } from "@/models/case.model.js";

// ── Constants ─────────────────────────────────────────────────────────────────

/**
 * Cairo timezone — same constant used in session.service.ts.
 * Africa/Cairo is UTC+2 (EET) with no DST since 2011.
 */
const CAIRO_TZ = "Africa/Cairo";

// ── Types ─────────────────────────────────────────────────────────────────────

interface PaginationMeta {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

/**
 * TaskAttachmentWithUrl — attachment sub-document enriched with a transient signed URL.
 * storageKey, storageExt, storageProvider are stripped before this type reaches the client.
 */
export type TaskAttachmentWithUrl = Omit<
  ITaskAttachment,
  "storageKey" | "storageProvider"
> & { signedUrl: string | null };

/**
 * TaskApiResponse — the shape returned by every service method.
 * The attachments array uses TaskAttachmentWithUrl instead of ITaskAttachment.
 */
export type TaskApiResponse = Omit<ITask, "attachments"> & {
  attachments: TaskAttachmentWithUrl[];
};

// ── Populate helpers ──────────────────────────────────────────────────────────

const LIST_POPULATE = [
  { path: "assignedTo", select: "firstName lastName avatarUrl" },
  { path: "assignedBy", select: "firstName lastName" },
  {
    path: "case",
    select: "internalFileNumber caseSubject",
  },
  { path: "createdBy", select: "firstName lastName" },
] as const;

// ── Service ───────────────────────────────────────────────────────────────────

export class TaskService {
  constructor(
    private readonly taskModel: Model<ITask>,
    private readonly userModel: Model<IUser>,
    private readonly caseService: CaseService,
  ) {}

  // ── Private: state machine ─────────────────────────────────────────────────

  /**
   * Allowed transitions map.
   * Terminal statuses (Completed, Cancelled) map to empty arrays.
   */
  private static readonly TASK_TRANSITIONS: Record<TaskStatus, TaskStatus[]> = {
    [TaskStatus.PENDING]: [TaskStatus.IN_PROGRESS, TaskStatus.CANCELLED],
    [TaskStatus.IN_PROGRESS]: [
      TaskStatus.PENDING,
      TaskStatus.COMPLETED,
      TaskStatus.CANCELLED,
    ],
    [TaskStatus.COMPLETED]: [], // terminal — immutable work record
    [TaskStatus.CANCELLED]: [], // terminal — soft-delete IS allowed
  };

  private static readonly TERMINAL_STATUSES = new Set<TaskStatus>([
    TaskStatus.COMPLETED,
    TaskStatus.CANCELLED,
  ]);

  private validateTaskTransition(current: TaskStatus, next: TaskStatus): void {
    if (TaskService.TERMINAL_STATUSES.has(current)) {
      throw new AppError(
        `حالة المهمة "${current}" نهائية ولا يمكن تغييرها.`,
        HTTPSTATUS.UNPROCESSABLE_ENTITY,
        ErrorCode.TASK_ALREADY_TERMINAL,
      );
    }

    const allowed = TaskService.TASK_TRANSITIONS[current] ?? [];
    if (!allowed.includes(next)) {
      throw new AppError(
        `لا يمكن الانتقال من حالة "${current}" إلى "${next}". الانتقالات المسموح بها: ${allowed.join(", ") || "لا يوجد"}.`,
        HTTPSTATUS.UNPROCESSABLE_ENTITY,
        ErrorCode.INVALID_TASK_TRANSITION,
      );
    }
  }

  // ── Private: Cairo timezone note prefix ───────────────────────────────────

  /**
   * Builds a timestamped note entry for appending to task.notes.
   * Uses Africa/Cairo timezone.
   *
   * Format: "[2025-11-15 14:30 Cairo — pending → in_progress] <text>"
   */
  private buildNoteEntry(
    fromStatus: TaskStatus,
    toStatus: TaskStatus,
    text: string,
  ): string {
    const nowCairo = toZonedTime(new Date(), CAIRO_TZ);
    const timestamp = format(nowCairo, "yyyy-MM-dd HH:mm");
    return `[${timestamp} Cairo — ${fromStatus} → ${toStatus}] ${text}`;
  }

  // ── Private: signed URL response transformer ──────────────────────────────

  /**
   * toApiResponse — strips storage fields from each attachment and generates
   * a transient signed URL. Called before every return statement.
   *
   * Why we strip storageKey / storageExt / storageProvider (§4.26):
   *   - storageKey reveals internal object key structure (security)
   *   - These are implementation details that clients must never depend on
   *   - Clients only ever receive the time-limited signed URL
   *
   * Why signed URL is generated here (not in controller):
   *   - The service owns the storage abstraction
   *   - Controllers must remain zero-logic
   */
  private async toApiResponse(task: ITask): Promise<TaskApiResponse> {
    const attachmentsWithUrls: TaskAttachmentWithUrl[] = await Promise.all(
      (task.attachments ?? []).map(async (att) => {
        let signedUrl: string | null = null;

        if (att.storageKey && att.storageProvider && att.storageExt) {
          try {
            signedUrl = await getProvider(
              att.storageProvider as StorageProvider,
            ).getSignedUrl(att.storageKey, att.storageExt);
          } catch (err) {
            console.warn(
              `[TaskService] Failed to generate signed URL for attachment ${att._id}:`,
              err,
            );
          }
        }

        // Strip storage internals; keep everything else
        const {
          storageKey: _sk,
          storageExt: _se,
          storageProvider: _sp,
          ...rest
        } = att as any;

        return { ...rest, signedUrl } as TaskAttachmentWithUrl;
      }),
    );

    return {
      ...(task as any),
      attachments: attachmentsWithUrls,
    } as TaskApiResponse;
  }

  private async toApiResponseArray(tasks: ITask[]): Promise<TaskApiResponse[]> {
    return Promise.all(tasks.map((t) => this.toApiResponse(t)));
  }

  // ── Private: validate assignedTo user ────────────────────────────────────

  /**
   * Validates that the assignedTo user exists, is active, and belongs to the
   * same tenant. Throws USER_NOT_FOUND if any check fails.
   */
  private async validateAssignee(
    assignedToId: string,
    tenantId: string,
  ): Promise<void> {
    const user = await this.userModel.findOne({
      _id: assignedToId,
      tenant: tenantId,
      isActive: true,
      isDeleted: false,
    });

    if (!user) {
      throw new AppError(
        "المستخدم المعين للمهمة غير موجود أو غير نشط في هذا المكتب.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.USER_NOT_FOUND,
      );
    }
  }

  // ── createTask ─────────────────────────────────────────────────────────────

  async createTask(
    req: Request,
    dto: CreateTaskDto,
  ): Promise<{ task: TaskApiResponse }> {
    const tenantFilter = getTenantFilter(req);
    const tenantId = tenantFilter.tenant;

    // 1. Validate assignee is active and belongs to this tenant
    await this.validateAssignee(dto.assignedTo, tenantId);

    // 2. If case is provided, validate it exists, belongs to tenant, and is not archived
    if (dto.case) {
      const caseDoc = await this.caseService.getInternalById(
        dto.case,
        tenantId,
      );

      if (!caseDoc) {
        throw new AppError(
          "القضية غير موجودة.",
          HTTPSTATUS.NOT_FOUND,
          ErrorCode.CASE_NOT_FOUND,
        );
      }

      if (caseDoc.status === CaseStatus.ARCHIVED) {
        throw new AppError(
          "لا يمكن إضافة مهام لقضية مؤرشفة.",
          HTTPSTATUS.UNPROCESSABLE_ENTITY,
          ErrorCode.CASE_IS_ARCHIVED,
        );
      }
    }

    // 3. Build clean DTO — strip any fields that should not come from the body
    const cleanDto = Object.fromEntries(
      Object.entries(dto).filter(([, v]) => v !== undefined),
    );

    const task = await this.taskModel.create({
      ...cleanDto,
      tenant: tenantId,
      assignedBy: req.user!._id, // always from JWT, never from body
      createdBy: req.user!._id, // always from JWT, never from body
      status: TaskStatus.PENDING,
    });

    // TD-31: Notification hook — no-op stub. Sprint 8 WhatsApp integration should
    // call `await this.notifyAssignee(task)` here after the DB write succeeds.

    const populated = await this.taskModel
      .findById(task._id)
      .populate(LIST_POPULATE as any)
      .lean();

    // ── TD-31 Resolution: WhatsApp task assignment notification ──────────────
    // Fire-and-forget — must never affect the HTTP response (§4.60, §4.65).
    // Gate check: whatsappEnabled must be true AND assignee must have a phone.
    // The assignee user document is already loaded during validateAssignee() above.
    // We load tenant here with a targeted lean query (no transaction — outside TX).
    (async () => {
      try {
        const tenantDoc = await Tenant.findById(tenantId)
          .select("settings")
          .lean();

        if (tenantDoc?.settings?.whatsappEnabled) {
          const assigneeUser = await this.userModel
            .findById(dto.assignedTo)
            .select("firstName lastName phone")
            .lean();

          if (assigneeUser?.phone) {
            notifyTaskAssigned({
              assigneePhone: assigneeUser.phone,
              assigneeName: `${assigneeUser.firstName} ${assigneeUser.lastName}`,
              taskTitle: task.title,
              dueDate: task.dueDate ?? null,
            }).catch((err) =>
              console.error("[WhatsApp] task_assigned_alert failed:", err),
            );
          }
        }
      } catch (err) {
        console.error(
          "[TaskService.createTask] WhatsApp gate check failed (non-fatal):",
          err,
        );
      }
    })();

    return { task: await this.toApiResponse(populated!) };
  }

  // ── listTasks ──────────────────────────────────────────────────────────────

  async listTasks(
    req: Request,
    query: ListTasksQueryDto,
  ): Promise<{ items: TaskApiResponse[]; pagination: PaginationMeta }> {
    const tenantFilter = getTenantFilter(req);

    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const skip = (page - 1) * limit;

    // countDocuments() does not trigger pre('find'), so the explicit filter is critical.
    const filter: Record<string, unknown> = {
      ...tenantFilter,
      isDeleted: false,
    };

    if (query.case) filter["case"] = query.case;
    if (query.assignedTo) filter["assignedTo"] = query.assignedTo;
    if (query.assignedBy) filter["assignedBy"] = query.assignedBy;
    if (query.status) filter["status"] = query.status;
    if (query.priority) filter["priority"] = query.priority;
    if (query.taskType) filter["taskType"] = query.taskType;

    // Overdue filter: past dueDate and not yet in a terminal status
    if (query.overdue === true) {
      filter["dueDate"] = { $lt: new Date(), $ne: null };
      filter["status"] = {
        $nin: [TaskStatus.COMPLETED, TaskStatus.CANCELLED],
      };
    }

    const [items, total] = await Promise.all([
      this.taskModel
        .find(filter)
        .populate(LIST_POPULATE as any)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      this.taskModel.countDocuments(filter),
    ]);

    return {
      items: await this.toApiResponseArray(items),
      pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  // ── getTaskById ────────────────────────────────────────────────────────────

  async getTaskById(
    req: Request,
    taskId: string,
  ): Promise<{ task: TaskApiResponse }> {
    const tenantFilter = getTenantFilter(req);

    // findById bypasses the pre('find') soft-delete hook.
    // FirmAdmin must be able to view soft-deleted tasks for audit purposes.
    const task = await this.taskModel
      .findById(taskId)
      .populate(LIST_POPULATE as any)
      .lean();

    if (!task) {
      throw new AppError(
        "المهمة غير موجودة.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.TASK_NOT_FOUND,
      );
    }

    // Cross-tenant guard — never leak existence to wrong tenant
    if (task.tenant.toString() !== tenantFilter.tenant) {
      throw new AppError(
        "المهمة غير موجودة.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.TASK_NOT_FOUND,
      );
    }

    return { task: await this.toApiResponse(task) };
  }

  // ── updateTask ─────────────────────────────────────────────────────────────

  async updateTask(
    req: Request,
    taskId: string,
    dto: UpdateTaskDto,
  ): Promise<{ task: TaskApiResponse }> {
    const tenantFilter = getTenantFilter(req);

    // findOne bypasses hook — add isDeleted: false explicitly
    const task = await this.taskModel.findOne({
      _id: taskId,
      ...tenantFilter,
      isDeleted: false,
    });

    if (!task) {
      throw new AppError(
        "المهمة غير موجودة.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.TASK_NOT_FOUND,
      );
    }

    // Terminal tasks are immutable (completed = work record; cancelled = closed intent)
    if (TaskService.TERMINAL_STATUSES.has(task.status)) {
      throw new AppError(
        `لا يمكن تعديل مهمة في حالة "${task.status}". هذه الحالة نهائية.`,
        HTTPSTATUS.UNPROCESSABLE_ENTITY,
        ErrorCode.TASK_ALREADY_TERMINAL,
      );
    }

    // Re-validate assignee if changing
    if (dto.assignedTo && dto.assignedTo !== task.assignedTo.toString()) {
      await this.validateAssignee(dto.assignedTo, tenantFilter.tenant);
    }

    // Defensively strip all immutable fields (Zod already excludes them,
    // but service-layer stripping is the second line of defence
    const updates = { ...dto } as any;
    delete updates.case;
    delete updates.taskType;
    delete updates.assignedBy;
    delete updates.createdBy;
    delete updates.completedAt;
    delete updates.tenant;
    delete updates.status;

    Object.assign(task, updates);
    await task.save();

    const populated = await this.taskModel
      .findById(task._id)
      .populate(LIST_POPULATE as any)
      .lean();

    return { task: await this.toApiResponse(populated!) };
  }

  // ── transitionStatus ───────────────────────────────────────────────────────

  async transitionStatus(
    req: Request,
    taskId: string,
    dto: TransitionTaskStatusDto,
  ): Promise<{ task: TaskApiResponse }> {
    const tenantFilter = getTenantFilter(req);

    const task = await this.taskModel.findOne({
      _id: taskId,
      ...tenantFilter,
      isDeleted: false,
    });

    if (!task) {
      throw new AppError(
        "المهمة غير موجودة.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.TASK_NOT_FOUND,
      );
    }

    // Enforce state machine — throws TASK_ALREADY_TERMINAL or INVALID_TASK_TRANSITION
    this.validateTaskTransition(task.status, dto.status);

    const previousStatus = task.status;

    // Apply the transition
    task.status = dto.status;

    // Auto-set completedAt when transitioning TO Completed
    if (dto.status === TaskStatus.COMPLETED) {
      task.completedAt = new Date();
    }

    // Clear completedAt when moving back to a non-terminal status
    // (only in_progress → pending is possible from a non-terminal)
    if (
      dto.status === TaskStatus.PENDING ||
      dto.status === TaskStatus.IN_PROGRESS
    ) {
      task.completedAt = null;
    }

    // Append timestamped note entry if notes provided
    if (dto.notes?.trim()) {
      const noteEntry = this.buildNoteEntry(
        previousStatus,
        dto.status,
        dto.notes.trim(),
      );
      task.notes = task.notes ? `${task.notes}\n${noteEntry}` : noteEntry;
    }

    await task.save();

    const populated = await this.taskModel
      .findById(task._id)
      .populate(LIST_POPULATE as any)
      .lean();

    return { task: await this.toApiResponse(populated!) };
  }

  // ── softDeleteTask ─────────────────────────────────────────────────────────

  async softDeleteTask(req: Request, taskId: string): Promise<void> {
    const tenantFilter = getTenantFilter(req);

    const task = await this.taskModel.findOne({
      _id: taskId,
      ...tenantFilter,
    });

    if (!task || task.isDeleted) {
      throw new AppError(
        "المهمة غير موجودة.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.TASK_NOT_FOUND,
      );
    }

    // Completed tasks are immutable work records — deletion refused (§6.1 handoff)
    if (task.status === TaskStatus.COMPLETED) {
      throw new AppError(
        "لا يمكن حذف مهمة مكتملة. سجل المهمة المنجزة لا يمكن إزالته.",
        HTTPSTATUS.UNPROCESSABLE_ENTITY,
        ErrorCode.TASK_ALREADY_TERMINAL,
      );
    }

    // Cancelled tasks CAN be soft-deleted (consistent with Session.cancelled precedent)

    task.isDeleted = true;
    task.deletedAt = new Date();
    await task.save();

    // TD-29: Attachment files are NOT physically deleted from storage on soft-delete.
    // storageKey / storageExt / storageProvider are preserved on the deleted document.
    // A scheduled reconciliation job (Sprint 12) will sweep these for orphaned files.
  }

  // ── addAttachment ──────────────────────────────────────────────────────────

  async addAttachment(
    req: Request,
    taskId: string,
    dto: UploadAttachmentDto,
    file: Express.Multer.File,
  ): Promise<{ task: TaskApiResponse }> {
    const tenantFilter = getTenantFilter(req);

    const task = await this.taskModel.findOne({
      _id: taskId,
      ...tenantFilter,
      isDeleted: false,
    });

    if (!task) {
      throw new AppError(
        "المهمة غير موجودة.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.TASK_NOT_FOUND,
      );
    }

    // Cannot attach files to terminal tasks (completed = closed record; cancelled = closed intent)
    if (TaskService.TERMINAL_STATUSES.has(task.status)) {
      throw new AppError(
        `لا يمكن إضافة مرفقات لمهمة في حالة "${task.status}". هذه الحالة نهائية.`,
        HTTPSTATUS.UNPROCESSABLE_ENTITY,
        ErrorCode.TASK_ALREADY_TERMINAL,
      );
    }

    // TD-30: No attachment count cap enforced here yet. Add before Sprint 9 frontend.

    // Build a stable, unique storage key for this attachment
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_");
    const storageKey = `task-attachments/${tenantFilter.tenant}/${taskId}/${Date.now()}-${safeName}`;

    // Upload to storage — storageExt MUST come from uploadResult (§4.19 / TD-21)
    const uploadResult = await getActiveProvider().upload(
      file.buffer,
      storageKey,
      file.mimetype,
    );

    // Atomically push the new attachment sub-document
    const updated = await this.taskModel
      .findOneAndUpdate(
        { _id: taskId, ...tenantFilter, isDeleted: false },
        {
          $push: {
            attachments: {
              name: dto.attachmentName,
              storageKey: uploadResult.storageKey,
              storageExt: uploadResult.storageExt, // from provider, NOT from body
              storageProvider: uploadResult.provider,
              uploadedBy: req.user!._id,
              uploadedAt: new Date(),
            },
          },
        },
        { returnDocument: "after" },
      )
      .populate(LIST_POPULATE as any)
      .lean();

    if (!updated) {
      // DB push failed after successful upload — attempt orphan cleanup (best effort)
      await getProvider(uploadResult.provider)
        .delete(uploadResult.storageKey, uploadResult.storageExt)
        .catch((err) =>
          console.warn(
            "[TaskService.addAttachment] Orphan file cleanup failed after DB push failure:",
            err,
          ),
        );

      throw new AppError(
        "فشل في إرفاق الملف بالمهمة.",
        HTTPSTATUS.INTERNAL_SERVER_ERROR,
        ErrorCode.INTERNAL_SERVER_ERROR,
      );
    }

    return { task: await this.toApiResponse(updated) };
  }

  // ── deleteAttachment ───────────────────────────────────────────────────────

  async deleteAttachment(
    req: Request,
    taskId: string,
    attachmentId: string,
  ): Promise<{ task: TaskApiResponse }> {
    const tenantFilter = getTenantFilter(req);

    // Find the task and locate the attachment sub-document first
    const task = await this.taskModel.findOne({
      _id: taskId,
      ...tenantFilter,
      isDeleted: false,
    });

    if (!task) {
      throw new AppError(
        "المهمة غير موجودة.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.TASK_NOT_FOUND,
      );
    }

    const targetAttachment = task.attachments.find(
      (a) => a._id?.toString() === attachmentId,
    );

    if (!targetAttachment) {
      throw new AppError(
        "المرفق غير موجود في هذه المهمة.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.TASK_ATTACHMENT_NOT_FOUND,
      );
    }

    // Remove the sub-document atomically
    const updated = await this.taskModel
      .findOneAndUpdate(
        { _id: taskId, ...tenantFilter, isDeleted: false },
        { $pull: { attachments: { _id: attachmentId } } },
        { returnDocument: "after" },
      )
      .populate(LIST_POPULATE as any)
      .lean();

    // Best-effort physical storage deletion — failure logs but does NOT fail the response.
    // Architecture rule: storage failure must NOT fail the HTTP response.
    // The record is already removed from the DB.
    if (
      targetAttachment.storageKey &&
      targetAttachment.storageProvider &&
      targetAttachment.storageExt
    ) {
      getProvider(targetAttachment.storageProvider as StorageProvider)
        .delete(targetAttachment.storageKey, targetAttachment.storageExt)
        .catch((err) =>
          console.warn(
            `[TaskService.deleteAttachment] Storage delete failed for key "${targetAttachment.storageKey}". File is orphaned (TD-29):`,
            err,
          ),
        );
    }

    return { task: await this.toApiResponse(updated!) };
  }

  // ── listTasksByCase ────────────────────────────────────────────────────────

  /**
   * Returns paginated tasks for a specific case.
   * Used by the nested GET /cases/:caseId/tasks endpoint.
   * Validates the case belongs to the tenant via CaseService.getInternalById().
   */
  async listTasksByCase(
    req: Request,
    caseId: string,
    query: ListCaseTasksQueryDto,
  ): Promise<{ items: TaskApiResponse[]; pagination: PaginationMeta }> {
    const tenantFilter = getTenantFilter(req);
    const tenantId = tenantFilter.tenant;

    // Validate case belongs to this tenant
    const caseDoc = await this.caseService.getInternalById(caseId, tenantId);
    if (!caseDoc) {
      throw new AppError(
        "القضية غير موجودة.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.CASE_NOT_FOUND,
      );
    }

    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const skip = (page - 1) * limit;

    const filter: Record<string, unknown> = {
      ...tenantFilter,
      case: caseId,
      isDeleted: false,
    };

    if (query.status) filter["status"] = query.status;

    const [items, total] = await Promise.all([
      this.taskModel
        .find(filter)
        .populate(LIST_POPULATE as any)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      this.taskModel.countDocuments(filter),
    ]);

    return {
      items: await this.toApiResponseArray(items),
      pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async listTasksByCases(
    req: Request,
    caseIds: string[],
    query: ListCaseTasksQueryDto,
  ): Promise<{ items: TaskApiResponse[]; pagination: PaginationMeta }> {
    const tenantFilter = getTenantFilter(req);
    const tenantId = tenantFilter.tenant;

    if (!caseIds.length) {
      throw new AppError(
        "يجب إرسال القضايا.",
        HTTPSTATUS.BAD_REQUEST,
        ErrorCode.INVALID_INPUT,
      );
    }

    // Validate all cases belong to tenant
    const casesCount = await Case.countDocuments({
      _id: { $in: caseIds },
      tenant: tenantId,
      isDeleted: false,
    });

    if (casesCount !== caseIds.length) {
      throw new AppError(
        "بعض القضايا غير موجودة.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.CASE_NOT_FOUND,
      );
    }

    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const skip = (page - 1) * limit;

    const filter: Record<string, unknown> = {
      ...tenantFilter,
      case: { $in: caseIds },
      isDeleted: false,
    };

    if (query.status) {
      filter["status"] = query.status;
    }

    const [items, total] = await Promise.all([
      this.taskModel
        .find(filter)
        .populate(LIST_POPULATE as any)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),

      this.taskModel.countDocuments(filter),
    ]);

    return {
      items: await this.toApiResponseArray(items),
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }
}
