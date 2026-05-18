import mongoose from "mongoose";
import type { Request } from "express";
import type { ClientSession, Model, Types } from "mongoose";
import { startOfDay, endOfDay, startOfWeek, endOfWeek } from "date-fns";
import { toZonedTime, fromZonedTime } from "date-fns-tz";
import type { ISession } from "@/models/session.model.js";
import type { ICase } from "@/models/case.model.js";
import type { CaseService } from "@/modules/cases/case.service.js";
import { AppError } from "@/utils/AppError.js";
import { HTTPSTATUS } from "@/config/http.js";
import { ErrorCode } from "@/enums/error-code.js";
import { SessionStatus } from "@/enums/session-status.enum.js";
import { CaseStatus } from "@/enums/case-status.enum.js";
import { getTenantFilter } from "@/middleware/enforceTenant.js";
import type {
  CreateSessionDto,
  UpdateSessionDto,
  RecordOutcomeDto,
  SessionQueryDto,
  CalendarDailyDto,
  CalendarWeeklyDto,
} from "./session.schemas.js";
import { getDayBoundariesUTC, getWeekBoundariesUTC } from "@/utils/date.js";

// ── Constants ─────────────────────────────────────────────────────────────────

/**
 * Cairo timezone identifier.
 * Africa/Cairo is UTC+2 (EET) with no DST since 2011.
 * TD-27: If the work week or timezone needs to change, this constant
 * and the boundary helpers below are the single change point.
 */
const CAIRO_TZ = "Africa/Cairo";

// ── Types ─────────────────────────────────────────────────────────────────────

interface PaginationMeta {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

// ── Populate helpers ──────────────────────────────────────────────────────────

/**
 * LIST_POPULATE — lightweight, used for paginated list and calendar responses.
 * Includes just enough to render a session row or calendar card.
 */
const LIST_POPULATE = [
  {
    path: "case",
    select: "internalFileNumber caseSubject client",
    populate: { path: "client", select: "fullNameAr" },
  },
  { path: "court", select: "nameAr nameEn" },
  { path: "department", select: "nameAr specialization" },
  { path: "attendedBy", select: "firstName lastName" },
  { path: "createdBy", select: "firstName lastName" },
] as const;

/**
 * DETAIL_POPULATE — full hydration, used for single-session GET.
 */
const DETAIL_POPULATE = [
  {
    path: "case",
    select:
      "internalFileNumber caseSubject status litigationDegree client responsibleLawyer",
    populate: [
      { path: "client", select: "fullNameAr fullNameEn phone" },
      { path: "responsibleLawyer", select: "firstName lastName" },
    ],
  },
  { path: "court", select: "nameAr nameEn courtType" },
  { path: "department", select: "nameAr nameEn specialization" },
  { path: "attendedBy", select: "firstName lastName avatarUrl" },
  { path: "createdBy", select: "firstName lastName" },
] as const;

// ── Service ───────────────────────────────────────────────────────────────────

export class SessionService {
  constructor(
    private readonly sessionModel: Model<ISession>,
    private readonly caseService: CaseService,
    private readonly caseModel: Model<ICase>,
  ) {}

  // ── Private: state machine ─────────────────────────────────────────────────

  /**
   * Allowed transitions map.
   * Terminal statuses (ATTENDED, CANCELLED) map to empty arrays.
   * Attempting any transition from a terminal status throws SESSION_ALREADY_TERMINAL.
   *
   * State machine:
   *   scheduled  → attended, adjourned, postponed, cancelled
   *   adjourned  → scheduled
   *   postponed  → scheduled
   *   attended   → (terminal)
   *   cancelled  → (terminal)
   */
  private static readonly VALID_TRANSITIONS: Record<
    SessionStatus,
    SessionStatus[]
  > = {
    [SessionStatus.SCHEDULED]: [
      SessionStatus.ATTENDED,
      SessionStatus.ADJOURNED,
      SessionStatus.POSTPONED,
      SessionStatus.CANCELLED,
    ],
    [SessionStatus.ADJOURNED]: [SessionStatus.SCHEDULED],
    [SessionStatus.POSTPONED]: [SessionStatus.SCHEDULED],
    [SessionStatus.ATTENDED]: [], // terminal
    [SessionStatus.CANCELLED]: [], // terminal
  };

  private static readonly TERMINAL_STATUSES = new Set<SessionStatus>([
    SessionStatus.ATTENDED,
    SessionStatus.CANCELLED,
  ]);

  private validateSessionTransition(
    current: SessionStatus,
    next: SessionStatus,
  ): void {
    if (SessionService.TERMINAL_STATUSES.has(current)) {
      throw new AppError(
        `حالة الجلسة "${current}" نهائية ولا يمكن تغييرها.`,
        HTTPSTATUS.UNPROCESSABLE_ENTITY,
        ErrorCode.SESSION_ALREADY_TERMINAL,
      );
    }

    const allowed = SessionService.VALID_TRANSITIONS[current] ?? [];
    if (!allowed.includes(next)) {
      throw new AppError(
        `لا يمكن الانتقال من حالة "${current}" إلى "${next}". الانتقالات المسموح بها من "${current}": ${allowed.join(", ") || "لا يوجد"}.`,
        HTTPSTATUS.UNPROCESSABLE_ENTITY,
        ErrorCode.INVALID_SESSION_TRANSITION,
      );
    }
  }

  // ── Private: Cairo timezone boundary helpers ───────────────────────────────

  // ── Private: case validation helper ───────────────────────────────────────

  /**
   * Verify a Case exists, belongs to the tenant, is not soft-deleted,
   * and is not archived (archived cases cannot receive new sessions).
   * Returns the lean Case document for use by the caller.
   */
  private async validateParentCase(
    caseId: string,
    tenantId: string,
  ): Promise<ICase> {
    // findOne bypasses the pre('find') soft-delete hook — we check isDeleted manually.
    const caseDoc = await this.caseModel
      .findOne({ _id: caseId, tenant: tenantId })
      .lean();

    if (!caseDoc || caseDoc.isDeleted) {
      throw new AppError(
        "القضية غير موجودة.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.CASE_NOT_FOUND,
      );
    }

    if (caseDoc.status === CaseStatus.ARCHIVED) {
      throw new AppError(
        "لا يمكن إضافة جلسات لقضية مؤرشفة.",
        HTTPSTATUS.UNPROCESSABLE_ENTITY,
        ErrorCode.CASE_IS_ARCHIVED,
      );
    }

    const sessions = await this.sessionModel.countDocuments({
      case: caseId,
      tenant: tenantId,
      isDeleted: false,
    });

    if (sessions) {
      throw new AppError(
        "لا يمكن إضافة جلسات لهذه القضية٫ سجل نتيجة الجلسه السابقه.",
        HTTPSTATUS.UNPROCESSABLE_ENTITY,
        ErrorCode.CASE_IS_ARCHIVED,
      );
    }

    return caseDoc;
  }

  // ── createSession ──────────────────────────────────────────────────────────

  async createSession(
    req: Request,
    dto: CreateSessionDto,
  ): Promise<{ session: ISession }> {
    const tenantFilter = getTenantFilter(req);

    // Validate the parent case belongs to this tenant and is not archived
    await this.validateParentCase(dto.case, tenantFilter.tenant);

    const mongoSession = await mongoose.startSession();
    mongoSession.startTransaction();
    let session: ISession;

    try {
      const cleanDto = Object.fromEntries(
        Object.entries(dto).filter(([, v]) => v !== undefined),
      );

      session = await this.sessionModel.create({
        ...cleanDto,
        tenant: tenantFilter.tenant,
        status: SessionStatus.SCHEDULED,
        createdBy: req.user!._id,
      });

      // Session adjourned/postponed with a future date — update Case
      await this.caseService.updateNextHearingDate(
        dto.case.toString(),
        tenantFilter.tenant,
        dto.hearingDate,
        mongoSession,
      );

      await mongoSession.commitTransaction();
    } catch (err) {
      await mongoSession.abortTransaction();
      throw err;
    } finally {
      mongoSession.endSession();
    }

    const populated = await this.sessionModel
      .findById(session._id)
      .populate(DETAIL_POPULATE as any)
      .lean();

    return { session: populated! };
  }

  // ── getSessions ────────────────────────────────────────────────────────────

  async getSessions(
    req: Request,
    query: SessionQueryDto,
  ): Promise<{ items: ISession[]; pagination: PaginationMeta }> {
    const tenantFilter = getTenantFilter(req);

    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const skip = (page - 1) * limit;

    // isDeleted: false added explicitly — countDocuments does not trigger the
    // pre('find') hook (§4.12 note on countDocuments).
    const filter: Record<string, unknown> = {
      ...tenantFilter,
      isDeleted: false,
    };

    if (query.case) filter["case"] = query.case;
    if (query.court) filter["court"] = query.court;
    if (query.status) filter["status"] = query.status;
    if (query.attendedBy) filter["attendedBy"] = query.attendedBy;

    // Date range filter on hearingDate (both bounds optional)
    if (query.from || query.to) {
      const dateFilter: Record<string, Date> = {};
      if (query.from) dateFilter["$gte"] = query.from;
      if (query.to) dateFilter["$lte"] = query.to;
      filter["hearingDate"] = dateFilter;
    }

    const [items, total] = await Promise.all([
      this.sessionModel
        .find(filter)
        .populate(LIST_POPULATE as any)
        .sort({ hearingDate: 1 }) // chronological — soonest first
        .skip(skip)
        .limit(limit)
        .lean(),
      this.sessionModel.countDocuments(filter),
    ]);

    return {
      items,
      pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  // ── getSessionById ─────────────────────────────────────────────────────────

  async getSessionById(
    req: Request,
    sessionId: string,
  ): Promise<{ session: ISession }> {
    const tenantFilter = getTenantFilter(req);

    // findOne bypasses the pre('find') soft-delete hook — intentional.
    // FirmAdmin must be able to view soft-deleted sessions for audit purposes (§4.12).
    const session = await this.sessionModel
      .findOne({ _id: sessionId, ...tenantFilter })
      .populate(DETAIL_POPULATE as any)
      .lean();

    if (!session) {
      throw new AppError(
        "الجلسة غير موجودة.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.SESSION_NOT_FOUND,
      );
    }

    return { session };
  }

  // ── updateSession ──────────────────────────────────────────────────────────

  /**
   * Update non-status fields on a session (hearingDate, court, department,
   * courtRoom, notes). Status transitions are handled exclusively by recordOutcome().
   *
   * Guard: sessions in terminal status (attended, cancelled) cannot be edited.
   * Guard: `case` field is immutable after creation — stripped defensively.
   */
  async updateSession(
    req: Request,
    sessionId: string,
    dto: UpdateSessionDto,
  ): Promise<{ session: ISession }> {
    const tenantFilter = getTenantFilter(req);

    // findOne bypasses hook — add isDeleted: false explicitly
    const session = await this.sessionModel.findOne({
      _id: sessionId,
      ...tenantFilter,
      isDeleted: false,
    });

    if (!session) {
      throw new AppError(
        "الجلسة غير موجودة.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.SESSION_NOT_FOUND,
      );
    }

    // Terminal sessions are immutable records
    if (SessionService.TERMINAL_STATUSES.has(session.status)) {
      throw new AppError(
        `لا يمكن تعديل جلسة في حالة "${session.status}". هذه الحالة نهائية.`,
        HTTPSTATUS.UNPROCESSABLE_ENTITY,
        ErrorCode.SESSION_ALREADY_TERMINAL,
      );
    }

    const mongoSession = await mongoose.startSession();
    mongoSession.startTransaction();

    try {
      // Defensive strip — case is immutable after creation
      const updates = { ...dto } as any;
      delete updates.case;
      delete updates.tenant;
      delete updates.createdBy;
      delete updates.status;

      Object.assign(session, updates);
      await session.save({ session: mongoSession });

      if (updates.hearingDate) {
        // Session adjourned/postponed with a future date — update Case
        await this.caseService.updateNextHearingDate(
          session.case.toString(),
          tenantFilter.tenant,
          updates.hearingDate,
          mongoSession,
        );
      }

      await mongoSession.commitTransaction();
    } catch (err) {
      await mongoSession.abortTransaction();
      throw err;
    } finally {
      mongoSession.endSession();
    }

    const populated = await this.sessionModel
      .findById(session._id)
      .populate(DETAIL_POPULATE as any)
      .lean();

    return { session: populated! };
  }

  // ── recordOutcome ──────────────────────────────────────────────────────────

  /**
   * Record a session outcome and drive the state machine transition.
   *
   * This is the most complex method in the module. It runs inside a Mongoose
   * transaction to guarantee atomicity across three possible writes:
   *   1. Session document update (status, outcome, nextHearingDate, etc.)
   *   2. Case.nextHearingDate propagation (when a future date is provided)
   *   3. Case.status transition to ADJOURNED (when session is adjourned and case is ACTIVE)
   *
   * TRANSACTION REQUIREMENT: MongoDB must be running as a replica set or Atlas cluster.
   * This is an existing project requirement (§1 Architecture Guardrails).
   *
   * Case status sync rules (from Sprint 5 Handoff §6):
   *   session → adjourned:  if case.status === ACTIVE, transition it to ADJOURNED
   *   session → attended:   no case status change; clear Case.nextHearingDate if no other future sessions exist
   *   session → postponed:  no case status change
   *   session → cancelled:  no case status change
   */
  async recordOutcome(
    req: Request,
    sessionId: string,
    dto: RecordOutcomeDto,
  ): Promise<{ session: ISession }> {
    const tenantFilter = getTenantFilter(req);
    const tenantId = tenantFilter.tenant;

    // Pre-transaction read — find and validate the session
    const session = await this.sessionModel.findOne({
      _id: sessionId,
      ...tenantFilter,
      isDeleted: false,
    });

    if (!session) {
      throw new AppError(
        "الجلسة غير موجودة.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.SESSION_NOT_FOUND,
      );
    }

    // Validate the transition before opening a transaction
    this.validateSessionTransition(session.status, dto.status);

    // Load parent case for status sync decisions
    const parentCase = await this.caseModel
      .findOne({ _id: session.case, tenant: tenantId })
      .lean();

    if (!parentCase) {
      throw new AppError(
        "القضية المرتبطة بالجلسة غير موجودة.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.CASE_NOT_FOUND,
      );
    }

    // ── Mongoose transaction ───────────────────────────────────────────────

    const mongoSession = await mongoose.startSession();
    mongoSession.startTransaction();

    try {
      // 1. Apply outcome fields to the session document
      session.status = dto.status;

      if (dto.outcome !== undefined) session.outcome = dto.outcome;
      if (dto.adjournmentReason !== undefined)
        session.adjournmentReason = dto.adjournmentReason;
      if (dto.nextHearingDate !== undefined)
        session.nextHearingDate = dto.nextHearingDate ?? null;
      // attendedBy: use provided override or default to the requesting user
      session.attendedBy = dto.attendedBy
        ? (new mongoose.Types.ObjectId(dto.attendedBy) as any)
        : (new mongoose.Types.ObjectId(req.user!._id) as any);

      await session.save({ session: mongoSession });

      // 2. Case.nextHearingDate propagation
      if (dto.nextHearingDate) {
        // Session adjourned/postponed with a future date — update Case
        await this.caseService.updateNextHearingDate(
          parentCase._id.toString(),
          tenantId,
          dto.nextHearingDate,
          mongoSession,
        );
        await this.sessionModel.create(
          [
            {
              tenant: session.tenant,
              case: session.case,
              hearingDate: dto.nextHearingDate,
              court: session.court,
              department: session.department,
              courtRoom: session.courtRoom,
              status: SessionStatus.SCHEDULED,
              createdBy: req.user!._id,
            },
          ],
          { session: mongoSession },
        );
      } else if (
        dto.status === (SessionStatus.ATTENDED || SessionStatus.CANCELLED)
      ) {
        // Session attended — clear Case.nextHearingDate if no other future
        // scheduled sessions exist for this case.
        const hasOtherScheduled = await this.sessionModel.exists({
          tenant: tenantId,
          case: parentCase._id,
          _id: { $ne: session._id },
          status: SessionStatus.SCHEDULED,
          hearingDate: { $gt: new Date() },
          isDeleted: false,
        });

        if (!hasOtherScheduled) {
          await this.caseService.updateNextHearingDate(
            parentCase._id.toString(),
            tenantId,
            null,
            mongoSession,
          );
        }
      }

      // 3. Case status sync — only when session is adjourned
      if (dto.status === SessionStatus.ADJOURNED) {
        // transitionToAdjourned is a no-op if case is already ADJOURNED
        await this.caseService.transitionToAdjourned(
          parentCase._id.toString(),
          tenantId,
          mongoSession,
        );
      }

      await mongoSession.commitTransaction();
    } catch (err) {
      await mongoSession.abortTransaction();
      throw err;
    } finally {
      mongoSession.endSession();
    }

    // Re-fetch with full population after transaction commit
    const populated = await this.sessionModel
      .findById(session._id)
      .populate(DETAIL_POPULATE as any)
      .lean();

    return { session: populated! };
  }

  // ── deleteSession ──────────────────────────────────────────────────────────

  /**
   * Soft-delete a session.
   *
   * Guard: sessions with status 'attended' cannot be deleted.
   * The outcome of an attended session is a legal record — it must not disappear.
   * Sessions with other terminal status ('cancelled') can be soft-deleted since
   * they represent an intent that was abandoned, not a recorded legal event.
   */
  async deleteSession(req: Request, sessionId: string): Promise<void> {
    const tenantFilter = getTenantFilter(req);

    const session = await this.sessionModel.findOne({
      _id: sessionId,
      ...tenantFilter,
    });

    if (!session || session.isDeleted) {
      throw new AppError(
        "الجلسة غير موجودة.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.SESSION_NOT_FOUND,
      );
    }

    // Attended sessions are immutable legal records — cannot be deleted
    if (session.status === SessionStatus.ATTENDED) {
      throw new AppError(
        "لا يمكن حذف جلسة تم حضورها. سجل الجلسة المنعقدة لا يمكن إزالته.",
        HTTPSTATUS.UNPROCESSABLE_ENTITY,
        ErrorCode.SESSION_ALREADY_TERMINAL,
      );
    }

    session.isDeleted = true;
    session.deletedAt = new Date();
    await session.save();
  }

  // ── getCalendarDay ─────────────────────────────────────────────────────────

  /**
   * Returns ALL non-deleted sessions on a single calendar day in Cairo timezone.
   * Not paginated — bounded to 1 day.
   *
   * The `date` parameter is any point-in-time on the target day.
   * The service computes Cairo start-of-day and end-of-day boundaries.
   */
  async getCalendarDay(
    req: Request,
    dto: CalendarDailyDto,
  ): Promise<{ date: string; sessions: ISession[] }> {
    const tenantFilter = getTenantFilter(req);
    const { start, end } = getDayBoundariesUTC(dto.date);

    const sessions = await this.sessionModel
      .find({
        ...tenantFilter,
        isDeleted: false,
        hearingDate: { $gte: start, $lte: end },
      })
      .populate(LIST_POPULATE as any)
      .sort({ hearingDate: 1 })
      .lean();

    // Return the normalised Cairo date string for the response envelope
    const cairoDate = toZonedTime(dto.date, CAIRO_TZ);
    const dateLabel = cairoDate.toISOString().substring(0, 10);

    return { date: dateLabel, sessions };
  }

  // ── getCalendarWeek ────────────────────────────────────────────────────────

  /**
   * Returns ALL non-deleted sessions for a full calendar week (Sun–Sat) in Cairo timezone.
   * Not paginated — bounded to 7 days.
   *
   * The `date` parameter is any point-in-time within the target week.
   * The service computes Cairo Sun–Sat boundaries.
   *
   * TD-27: Week start day (Sunday) is defined in getWeekBoundariesUTC().
   * The frontend should visually de-emphasize Friday and Saturday.
   */
  async getCalendarWeek(
    req: Request,
    dto: CalendarWeeklyDto,
  ): Promise<{
    weekStart: string;
    weekEnd: string;
    sessions: ISession[];
  }> {
    const tenantFilter = getTenantFilter(req);
    const { start, end } = getWeekBoundariesUTC(dto.date);

    const sessions = await this.sessionModel
      .find({
        ...tenantFilter,
        isDeleted: false,
        hearingDate: { $gte: start, $lte: end },
      })
      .populate(LIST_POPULATE as any)
      .sort({ hearingDate: 1 })
      .lean();

    // Return ISO date strings for both week boundaries (Cairo local date)
    const weekStartCairo = toZonedTime(start, CAIRO_TZ);
    const weekEndCairo = toZonedTime(end, CAIRO_TZ);

    return {
      weekStart: weekStartCairo.toISOString().substring(0, 10),
      weekEnd: weekEndCairo.toISOString().substring(0, 10),
      sessions,
    };
  }
}
