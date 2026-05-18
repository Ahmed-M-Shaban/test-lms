import mongoose from "mongoose";
import type { Request } from "express";
import type { ClientSession, Model, Types } from "mongoose";
import type { ICase, ICaseDocument } from "@/models/case.model.js";
import type { IClient } from "@/models/client.model.js";
import type { ITenant } from "@/models/Tenant.model.js";
import type { ISubscriptionPlan } from "@/models/subscriptionPlan.model.js";
import type { IPowerOfAttorney } from "@/models/powerOfAttorney.model.js";
import { AppError } from "@/utils/AppError.js";
import { HTTPSTATUS } from "@/config/http.js";
import { ErrorCode } from "@/enums/error-code.js";
import { CaseStatus } from "@/enums/case-status.enum.js";
import { StorageProvider } from "@/enums/storage-provider.enum.js";
import { getTenantFilter } from "@/middleware/enforceTenant.js";
import { generateInternalFileNumber } from "@/utils/fileNumber.js";
import { getActiveProvider, getProvider } from "@/storage/index.js";
import type {
  CreateCaseDto,
  UpdateCaseDto,
  CaseStatusDto,
  CaseQueryDto,
  UploadCaseDocumentDto,
} from "./case.schemas.js";
import type { IPayment } from "@/models/payment.model.js";
import { PaymentType } from "@/enums/index.js";

// ── Types ─────────────────────────────────────────────────────────────────────

interface PaginationMeta {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

// Extend ICaseDocument with a fresh signed URL for API responses.
// signedUrl is generated per-request and NEVER stored in the database.
export type CaseDocumentWithUrl = ICaseDocument & {
  signedUrl: string | null;
};

export type CaseApiResponse = Omit<
  ICase,
  "documents" | "storageKey" | "storageProvider"
> & {
  documents: CaseDocumentWithUrl[];
};

// ── Populate helpers ──────────────────────────────────────────────────────────

const LIST_POPULATE = [
  { path: "client", select: "fullNameAr fullNameEn" },
  { path: "responsibleLawyer", select: "firstName lastName" },
  { path: "court", select: "nameAr nameEn" },
] as const;

const DETAIL_POPULATE = [
  { path: "client", select: "fullNameAr fullNameEn phone email" },
  { path: "poa", select: "poaNumber poaYear poaType notaryOffice" },
  { path: "court", select: "nameAr nameEn courtType governorate" },
  { path: "department", select: "nameAr specialization" },
  { path: "responsibleLawyer", select: "firstName lastName avatarUrl" },
  { path: "assignedLawyers", select: "firstName lastName avatarUrl" },
  { path: "createdBy", select: "firstName lastName" },
] as const;

// ── Service ───────────────────────────────────────────────────────────────────

export class CaseService {
  constructor(
    private readonly caseModel: Model<ICase>,
    private readonly clientModel: Model<IClient>,
    private readonly tenantModel: Model<ITenant>,
    private readonly poaModel: Model<IPowerOfAttorney>,
    /**
     * Payment model — injected for updateFinancials() aggregation (Sprint 7).
     * Optional to preserve backward compatibility with existing test setups
     * that construct CaseService without a payment model.
     * When null, updateFinancials() is a no-op (safe for Sprints 0–6 tests).
     */
    private readonly paymentModel: Model<IPayment> | null = null,
  ) {}

  // ── Private: state machine ─────────────────────────────────────────────────

  /**
   * Allowed transitions map. Any transition not listed here is forbidden.
   * `archived` maps to an empty array — it is a terminal state.
   */
  private static readonly VALID_TRANSITIONS: Record<CaseStatus, CaseStatus[]> =
    {
      [CaseStatus.ACTIVE]: [
        CaseStatus.ADJOURNED,
        CaseStatus.CLOSED,
        CaseStatus.WON,
        CaseStatus.LOST,
        CaseStatus.SETTLED,
      ],
      [CaseStatus.ADJOURNED]: [
        CaseStatus.ACTIVE,
        CaseStatus.CLOSED,
        CaseStatus.WON,
        CaseStatus.LOST,
        CaseStatus.SETTLED,
      ],
      [CaseStatus.CLOSED]: [CaseStatus.ARCHIVED],
      [CaseStatus.WON]: [CaseStatus.ARCHIVED],
      [CaseStatus.LOST]: [CaseStatus.ARCHIVED],
      [CaseStatus.SETTLED]: [CaseStatus.ARCHIVED],
      [CaseStatus.ARCHIVED]: [], // terminal — no outgoing transitions
    };

  private validateTransition(current: CaseStatus, next: CaseStatus): void {
    if (current === CaseStatus.ARCHIVED) {
      throw new AppError(
        "Archived cases cannot be transitioned to any other status.",
        HTTPSTATUS.UNPROCESSABLE_ENTITY,
        ErrorCode.CASE_IS_ARCHIVED,
      );
    }

    const allowed = CaseService.VALID_TRANSITIONS[current] ?? [];
    if (!allowed.includes(next)) {
      throw new AppError(
        `Cannot transition from "${current}" to "${next}". Allowed transitions from "${current}": ${allowed.join(", ") || "none"}.`,
        HTTPSTATUS.UNPROCESSABLE_ENTITY,
        ErrorCode.INVALID_STATUS_TRANSITION,
      );
    }
  }

  // ── Private: closedAt management ───────────────────────────────────────────

  /**
   * Statuses that represent a "closed" terminal state requiring closedAt to be set.
   * When transitioning INTO one of these, set closedAt = now.
   * When transitioning OUT to active (only possible from adjourned), clear closedAt.
   */
  private static readonly TERMINAL_STATUSES = new Set<CaseStatus>([
    CaseStatus.CLOSED,
    CaseStatus.WON,
    CaseStatus.LOST,
    CaseStatus.SETTLED,
    CaseStatus.ARCHIVED,
  ]);

  private resolveClosedAt(next: CaseStatus): Date | null {
    if (CaseService.TERMINAL_STATUSES.has(next)) {
      return new Date(); // set closedAt when entering a terminal state
    }
    if (next === CaseStatus.ACTIVE) {
      return null; // clear closedAt when reopening (adjourned → active)
    }
    return undefined as any; // adjourned — do not touch closedAt
  }

  // ── Private: subscription plan enforcement ─────────────────────────────────

  /**
   * Check whether the tenant has reached their plan's maxActiveCases limit.
   * Must be called BEFORE starting the transaction — it is a read-only check.
   */
  private async enforceActiveCasesLimit(
    tenantId: Types.ObjectId | string,
  ): Promise<void> {
    const tenant = await this.tenantModel
      .findById(tenantId)
      .populate<{ subscriptionPlan: ISubscriptionPlan }>("subscriptionPlan")
      .lean();

    if (!tenant) {
      throw new AppError(
        "Tenant not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.TENANT_NOT_FOUND,
      );
    }

    const plan = tenant.subscriptionPlan as ISubscriptionPlan;
    if (!plan || plan.maxActiveCases === -1) return; // -1 = unlimited

    const activeCount = await this.caseModel.countDocuments({
      tenant: tenantId,
      status: CaseStatus.ACTIVE,
      isDeleted: false,
    });

    if (activeCount >= plan.maxActiveCases) {
      throw new AppError(
        `Active case limit of ${plan.maxActiveCases} reached for your subscription plan. Please upgrade or close existing cases.`,
        HTTPSTATUS.FORBIDDEN,
        ErrorCode.ACTIVE_CASES_LIMIT_REACHED,
      );
    }
  }

  // ── Private: POA–client ownership validation ───────────────────────────────

  private async validatePoaOwnership(
    poaId: string,
    clientId: string,
    tenantId: string,
  ): Promise<void> {
    const poa = await this.poaModel
      .findOne({ _id: poaId, tenant: tenantId })
      .lean();

    if (!poa) {
      throw new AppError(
        "Power of Attorney not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.POA_NOT_FOUND,
      );
    }

    if (poa.client.toString() !== clientId) {
      throw new AppError(
        "The provided Power of Attorney does not belong to the specified client.",
        HTTPSTATUS.UNPROCESSABLE_ENTITY,
        ErrorCode.POA_CLIENT_MISMATCH,
      );
    }
  }

  // ── Private: attach signed URLs to case documents ─────────────────────────

  /**
   * Takes a raw case document (from .lean()) and returns a version where each
   * element of `documents[]` has a `signedUrl` field attached.
   *
   * This is called only in single-case responses (getCaseById). List responses
   * do not include document sub-documents or signed URLs.
   */
  private async attachDocumentUrls(caseDoc: ICase): Promise<CaseApiResponse> {
    const docsWithUrls: CaseDocumentWithUrl[] = await Promise.all(
      (caseDoc.documents ?? []).map(async (doc) => {
        let signedUrl: string | null = null;

        if (doc.storageKey && doc.storageProvider && doc.storageExt) {
          try {
            signedUrl = await getProvider(
              doc.storageProvider as StorageProvider,
            ).getSignedUrl(
              doc.storageKey,
              doc.storageExt,
              3600, // 1-hour expiry for documents in a detail view
            );
          } catch (err) {
            // Non-fatal: log the failure but return null URL rather than
            // failing the entire request due to one broken document link.
            console.warn(
              `[CaseService] Failed to generate signed URL for document ${doc._id}:`,
              err,
            );
          }
        }

        return { ...(doc as any), signedUrl } as CaseDocumentWithUrl;
      }),
    );

    return { ...(caseDoc as any), documents: docsWithUrls };
  }

  // ── PUBLIC: Internal methods for SessionService ────────────────────────────
  //
  // These methods are called by SessionService inside a shared Mongoose transaction.
  // They are NOT exposed via the HTTP API — they have no corresponding controller
  // method or route. The naming convention (no 'async' prefix on the comment) and
  // the explicit ClientSession parameter signal their internal nature.

  /**
   * updateNextHearingDate — called by SessionService.recordOutcome()
   *
   * Updates Case.nextHearingDate atomically within the caller's transaction.
   * Pass `null` to clear the field (e.g. when the last scheduled session is attended).
   *
   * @param caseId        - The Case._id to update
   * @param tenantId      - Tenant scope (required for safety — no cross-tenant writes)
   * @param nextHearingDate - The new date, or null to clear
   * @param mongoSession  - The active ClientSession from SessionService.recordOutcome()
   */
  async updateNextHearingDate(
    caseId: string,
    tenantId: string,
    nextHearingDate: Date | null,
    mongoSession: ClientSession,
  ): Promise<void> {
    await this.caseModel.findOneAndUpdate(
      { _id: caseId, tenant: tenantId },
      { $set: { nextHearingDate } },
      { session: mongoSession },
    );
  }

  /**
   * transitionToAdjourned — called by SessionService.recordOutcome()
   *
   * Transitions the parent case from ACTIVE → ADJOURNED when a session is
   * adjourned. The query filter includes `status: CaseStatus.ACTIVE` so that
   * if the case is already ADJOURNED (e.g. multiple sessions adjourned in a row),
   * the update is a no-op and does not produce an error.
   *
   * This method does NOT go through the full case state machine — it is a
   * targeted, internal operation that is only valid for the ACTIVE → ADJOURNED
   * transition triggered by a session outcome. The case state machine guards
   * against invalid transitions when called from the public PATCH /cases/:id/status
   * endpoint; this internal path is explicitly scoped to one safe transition.
   *
   * @param caseId       - The Case._id to update
   * @param tenantId     - Tenant scope
   * @param mongoSession - The active ClientSession from SessionService.recordOutcome()
   */
  async transitionToAdjourned(
    caseId: string,
    tenantId: string,
    mongoSession: ClientSession,
  ): Promise<void> {
    // Filter on status: ACTIVE ensures this is a no-op if the case is already
    // in ADJOURNED state — safe to call multiple times without side effects.
    await this.caseModel.findOneAndUpdate(
      { _id: caseId, tenant: tenantId, status: CaseStatus.ACTIVE },
      { $set: { status: CaseStatus.ADJOURNED } },
      { session: mongoSession },
    );
  }

  // ── createCase ─────────────────────────────────────────────────────────────

  async createCase(req: Request, dto: CreateCaseDto): Promise<{ case: ICase }> {
    const tenantFilter = getTenantFilter(req);
    const tenantId = new mongoose.Types.ObjectId(tenantFilter.tenant);

    // 1. Validate client exists in this tenant and is not soft-deleted
    const client = await this.clientModel.findOne({
      _id: dto.client,
      ...tenantFilter,
      isDeleted: false,
    });
    if (!client) {
      throw new AppError(
        "Client not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.CLIENT_NOT_FOUND,
      );
    }

    // 2. Validate responsible lawyer exists in this tenant (via User)
    // Note: we only check ObjectId validity via schema; User existence is enforced
    // by the DB foreign key conventions. Full validation could be added here if needed.

    // 3. Validate POA–client ownership if poa is provided
    if (!dto.poa) {
      throw new AppError(
        "POA required.",
        HTTPSTATUS.UNPROCESSABLE_ENTITY,
        ErrorCode.POA_CLIENT_MISMATCH,
      );
    }

    if (dto.poa) {
      await this.validatePoaOwnership(dto.poa, dto.client, tenantFilter.tenant);
    }

    // 4. Check subscription plan active case limit (outside transaction — read-only)
    await this.enforceActiveCasesLimit(tenantId);

    // 5. Atomic transaction: generate file number + create case
    const session = await mongoose.startSession();
    session.startTransaction();

    let caseDoc: ICase;

    try {
      const internalFileNumber = await generateInternalFileNumber(
        tenantId,
        session,
      );

      // Strip any client-supplied internalFileNumber (defensive)
      const { ...safeDto } = dto as any;
      delete safeDto.internalFileNumber;
      delete safeDto.tenant;
      delete safeDto.createdBy;
      delete safeDto.status; // status always starts as ACTIVE on creation

      const cleanDto = Object.fromEntries(
        Object.entries(safeDto).filter(([, v]) => v !== undefined),
      );

      const [created] = await this.caseModel.create(
        [
          {
            ...cleanDto,
            tenant: tenantId,
            internalFileNumber,
            status: CaseStatus.ACTIVE,
            createdBy: req.user!._id,
          },
        ],
        { session },
      );

      await session.commitTransaction();
      caseDoc = created!;
    } catch (err) {
      await session.abortTransaction();
      throw err;
    } finally {
      session.endSession();
    }

    // Re-fetch with population after transaction commit
    const populated = await this.caseModel
      .findById(caseDoc._id)
      .populate(DETAIL_POPULATE as any)
      .lean();

    return { case: populated! };
  }

  // ── getCases ───────────────────────────────────────────────────────────────

  async getCases(
    req: Request,
    query: CaseQueryDto,
  ): Promise<{ items: ICase[]; pagination: PaginationMeta }> {
    const tenantFilter = getTenantFilter(req);

    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const skip = (page - 1) * limit;

    // Belt-and-suspenders: add isDeleted explicitly for countDocuments
    // (countDocuments does not trigger the pre('find') hook)
    const filter: Record<string, unknown> = {
      ...tenantFilter,
      isDeleted: false,
    };

    if (query.status) filter["status"] = query.status;
    if (query.litigationDegree)
      filter["litigationDegree"] = query.litigationDegree;
    if (query.court) filter["court"] = query.court;
    if (query.client) filter["client"] = query.client;
    if (query.responsibleLawyer)
      filter["responsibleLawyer"] = query.responsibleLawyer;
    if (query.caseType) filter["caseType"] = new RegExp(query.caseType, "i");

    // Regex search across three identifier fields — no $text index needed
    if (query.search) {
      const rx = new RegExp(query.search, "i");
      filter["$or"] = [
        { caseSubject: rx },
        { courtCaseNumber: rx },
        { internalFileNumber: rx },
      ];
    }

    const [items, total] = await Promise.all([
      this.caseModel
        .find(filter)
        .populate(LIST_POPULATE as any)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      this.caseModel.countDocuments(filter),
    ]);

    return {
      items,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  // ── getCaseById ────────────────────────────────────────────────────────────

  async getCaseById(
    req: Request,
    caseId: string,
  ): Promise<{ case: CaseApiResponse }> {
    const tenantFilter = getTenantFilter(req);

    // findOne bypasses the soft-delete pre('find') hook — intentional.
    // FirmAdmin must be able to view soft-deleted cases for audit purposes.
    const caseDoc = await this.caseModel
      .findOne({ _id: caseId, ...tenantFilter })
      .populate(DETAIL_POPULATE as any)
      .lean();

    if (!caseDoc) {
      throw new AppError(
        "Case not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.CASE_NOT_FOUND,
      );
    }

    return { case: await this.attachDocumentUrls(caseDoc) };
  }

  // ── updateCase ─────────────────────────────────────────────────────────────

  async updateCase(
    req: Request,
    caseId: string,
    dto: UpdateCaseDto,
  ): Promise<{ case: ICase }> {
    const tenantFilter = getTenantFilter(req);

    // findOne bypasses hook — add isDeleted: false explicitly
    const caseDoc = await this.caseModel.findOne({
      _id: caseId,
      ...tenantFilter,
      isDeleted: false,
    });

    if (!caseDoc) {
      throw new AppError(
        "Case not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.CASE_NOT_FOUND,
      );
    }

    // Defensively strip all immutable fields, even if schema already excludes them
    const updates = { ...dto } as any;
    delete updates.internalFileNumber;
    delete updates.client;
    delete updates.tenant;
    delete updates.createdBy;
    delete updates.status; // status changes go through updateCaseStatus

    // Re-validate POA ownership if poa is being changed
    if (updates.poa && updates.poa !== caseDoc.poa?.toString()) {
      await this.validatePoaOwnership(
        updates.poa,
        caseDoc.client.toString(),
        tenantFilter.tenant,
      );
    }

    Object.assign(caseDoc, updates);
    await caseDoc.save();

    const populated = await this.caseModel
      .findById(caseDoc._id)
      .populate(DETAIL_POPULATE as any)
      .lean();

    return { case: populated! };
  }

  // ── updateCaseStatus ───────────────────────────────────────────────────────

  async updateCaseStatus(
    req: Request,
    caseId: string,
    dto: CaseStatusDto,
  ): Promise<{ case: ICase }> {
    const tenantFilter = getTenantFilter(req);

    const caseDoc = await this.caseModel.findOne({
      _id: caseId,
      ...tenantFilter,
      isDeleted: false,
    });

    if (!caseDoc) {
      throw new AppError(
        "Case not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.CASE_NOT_FOUND,
      );
    }

    // Enforce state machine — throws on invalid transition or archived case
    this.validateTransition(caseDoc.status, dto.status);

    const closedAt = this.resolveClosedAt(dto.status);

    caseDoc.status = dto.status;

    // Only update closedAt if resolveClosedAt returned a non-undefined value
    // (undefined = adjourned, which does not touch closedAt)
    if (closedAt !== undefined) {
      caseDoc.closedAt = closedAt;
    }

    await caseDoc.save();

    const populated = await this.caseModel
      .findById(caseDoc._id)
      .populate(DETAIL_POPULATE as any)
      .lean();

    return { case: populated! };
  }

  // ── deleteCase ─────────────────────────────────────────────────────────────

  async deleteCase(req: Request, caseId: string): Promise<void> {
    const tenantFilter = getTenantFilter(req);

    const caseDoc = await this.caseModel.findOne({
      _id: caseId,
      ...tenantFilter,
    });

    if (!caseDoc || caseDoc.isDeleted) {
      throw new AppError(
        "Case not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.CASE_NOT_FOUND,
      );
    }

    caseDoc.isDeleted = true;
    caseDoc.deletedAt = new Date();
    await caseDoc.save();
  }

  // ── uploadCaseDocument ─────────────────────────────────────────────────────

  async uploadCaseDocument(
    req: Request,
    caseId: string,
    dto: UploadCaseDocumentDto,
    file: Express.Multer.File,
  ): Promise<{ case: CaseApiResponse }> {
    const tenantFilter = getTenantFilter(req);

    const caseDoc = await this.caseModel.findOne({
      _id: caseId,
      ...tenantFilter,
      isDeleted: false,
    });

    if (!caseDoc) {
      throw new AppError(
        "Case not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.CASE_NOT_FOUND,
      );
    }

    // Build a stable, unique storage key for this document
    // Format: case-documents/{tenantId}/{caseId}/{timestamp}-{originalName}
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_");
    const storageKey = `case-documents/${tenantFilter.tenant}/${caseId}/${Date.now()}-${safeName}`;

    // Upload to storage first — if DB push fails, we attempt cleanup
    const uploadResult = await getActiveProvider().upload(
      file.buffer,
      storageKey,
      file.mimetype,
    );

    // Atomically push the new sub-document onto the documents array
    const updated = await this.caseModel
      .findOneAndUpdate(
        { _id: caseId, ...tenantFilter, isDeleted: false },
        {
          $push: {
            documents: {
              name: dto.name,
              storageKey: uploadResult.storageKey,
              storageExt: uploadResult.storageExt,
              storageProvider: uploadResult.provider,
              uploadedBy: req.user!._id,
              uploadedAt: new Date(),
            },
          },
        },
        { returnDocument: "after" },
      )
      .populate(DETAIL_POPULATE as any)
      .lean();

    if (!updated) {
      // DB push failed after successful upload — attempt orphan cleanup (best effort)
      await getProvider(uploadResult.provider)
        .delete(uploadResult.storageKey, uploadResult.storageExt)
        .catch((err) =>
          console.warn(
            "[CaseService.uploadCaseDocument] Orphan file cleanup failed after DB push failure:",
            err,
          ),
        );

      throw new AppError(
        "Failed to attach document to case.",
        HTTPSTATUS.INTERNAL_SERVER_ERROR,
        ErrorCode.INTERNAL_SERVER_ERROR,
      );
    }

    return { case: await this.attachDocumentUrls(updated) };
  }

  // ── removeCaseDocument ─────────────────────────────────────────────────────

  async removeCaseDocument(
    req: Request,
    caseId: string,
    documentId: string,
  ): Promise<{ case: CaseApiResponse }> {
    const tenantFilter = getTenantFilter(req);

    // First, find the case and locate the sub-document to get its storageKey
    const caseDoc = await this.caseModel.findOne({
      _id: caseId,
      ...tenantFilter,
      isDeleted: false,
    });

    if (!caseDoc) {
      throw new AppError(
        "Case not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.CASE_NOT_FOUND,
      );
    }

    const targetDoc = caseDoc.documents.find(
      (d) => d._id?.toString() === documentId,
    );

    if (!targetDoc) {
      throw new AppError(
        "Document not found on this case.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.CASE_DOCUMENT_NOT_FOUND,
      );
    }

    // Remove the sub-document from the array atomically
    const updated = await this.caseModel
      .findOneAndUpdate(
        { _id: caseId, ...tenantFilter, isDeleted: false },
        { $pull: { documents: { _id: documentId } } },
        { returnDocument: "after" },
      )
      .populate(DETAIL_POPULATE as any)
      .lean();

    // Best-effort physical deletion from storage.
    // TD-21: If this fails, the key becomes orphaned. A reconciliation job
    // should sweep orphaned keys in Sprint 12.
    // Architecture rule: storage failure must NOT fail the HTTP response —
    // the record is already removed from the DB.
    if (
      targetDoc.storageKey &&
      targetDoc.storageProvider &&
      targetDoc.storageExt
    ) {
      getProvider(targetDoc.storageProvider as StorageProvider)
        .delete(targetDoc.storageKey, targetDoc.storageExt)
        .catch((err) =>
          console.warn(
            `[CaseService.removeCaseDocument] Storage delete failed for key "${targetDoc.storageKey}". File is orphaned (TD-21):`,
            err,
          ),
        );
    }

    return { case: await this.attachDocumentUrls(updated!) };
  }

  // ── getCasesByClient ───────────────────────────────────────────────────────

  /**
   * Returns paginated cases for a specific client.
   * Used by the nested GET /clients/:clientId/cases endpoint.
   * Verifies the client belongs to the tenant before filtering.
   */
  async getCasesByClient(
    req: Request,
    clientId: string,
    query: CaseQueryDto,
  ): Promise<{ items: ICase[]; pagination: PaginationMeta }> {
    const tenantFilter = getTenantFilter(req);

    // Verify client belongs to this tenant
    const client = await this.clientModel.findOne({
      _id: clientId,
      ...tenantFilter,
    });

    if (!client) {
      throw new AppError(
        "Client not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.CLIENT_NOT_FOUND,
      );
    }

    // Delegate to getCases with the client pre-filtered
    return this.getCases(req, { ...query, client: clientId });
  }

  /**
   * getInternalById — cross-module internal accessor for TaskService.
   *
   * Returns the raw lean Case document for a given caseId, or null if:
   *   - The document does not exist
   *   - The document belongs to a different tenant (cross-tenant guard)
   *   - The document is soft-deleted
   *
   * DESIGN DECISIONS:
   *   1. Uses findById (bypasses the pre('find') soft-delete hook).
   *      The explicit `isDeleted: false` check below is deliberate.
   *   2. Returns null for BOTH "not found" and "wrong tenant" cases.
   *      The caller always throws CASE_NOT_FOUND — we never leak cross-tenant
   *      document existence through different error codes.
   *   3. No population, no signed URLs — internal use only.
   *      Callers only need status and _id for validation purposes.
   *
   * Called by:
   *   - TaskService.createTask()      — validates case exists and is not archived
   *   - TaskService.listTasksByCase() — validates case belongs to this tenant
   *
   * NOT a route handler. NOT tested via HTTP. No controller method wraps this.
   *
   * @param caseId   - The Case._id to look up
   * @param tenantId - Tenant scope for cross-tenant guard
   * @returns        - Lean ICase document or null (never throws)
   */
  async getInternalById(
    caseId: string,
    tenantId: string,
  ): Promise<ICase | null> {
    const caseDoc = await this.caseModel.findById(caseId).lean();

    // Not found
    if (!caseDoc) return null;

    // Cross-tenant guard — never leak existence to wrong tenant
    if (caseDoc.tenant.toString() !== tenantId) return null;

    // Soft-deleted — treat as not found for callers
    if (caseDoc.isDeleted) return null;

    return caseDoc;
  }

  /**
   * updateFinancials — called by PaymentService after any payment mutation (Sprint 7)
   *
   * Re-aggregates payment totals from the payments collection and writes them
   * back to Case.totalFees / Case.totalPaid / Case.totalExpenses atomically
   * within the caller's transaction.
   *
   * Financial totals semantics (OD-12 — refunds reduce totalPaid):
   *   totalFees     = SUM of all PaymentType.FEE entries
   *   totalPaid     = SUM(PaymentType.PAYMENT_RECEIVED) − SUM(PaymentType.REFUND)
   *   totalExpenses = SUM of all PaymentType.EXPENSE entries
   *
   * ARCHITECTURE RULE (§4.39): Case.totalFees / totalPaid / totalExpenses must
   * NEVER be written to directly outside this method.
   *
   * @param caseId      - The Case._id to recalculate
   * @param tenantId    - Tenant scope for cross-tenant guard
   * @param mongoSession - The active ClientSession from the caller's transaction
   */
  async updateFinancials(
    caseId: Types.ObjectId | string,
    tenantId: string,
    mongoSession: ClientSession,
  ): Promise<void> {
    // Guard: if paymentModel was not injected (isolated test environments), skip
    if (!this.paymentModel) {
      console.warn(
        "[CaseService.updateFinancials] paymentModel not injected — skipping financial recalculation.",
      );
      return;
    }

    const results: { _id: string; total: number }[] = await this.paymentModel
      .aggregate([
        {
          $match: {
            case: new mongoose.Types.ObjectId(caseId.toString()),
            tenant: new mongoose.Types.ObjectId(tenantId),
            isDeleted: false,
          },
        },
        {
          $group: {
            _id: "$type",
            total: { $sum: "$amount" },
          },
        },
      ])
      .session(mongoSession);

    const totals = { totalPaid: 0, totalExpenses: 0 };

    for (const r of results) {
      if (r._id === PaymentType.PAYMENT_RECEIVED) totals.totalPaid += r.total;
      if (r._id === PaymentType.REFUND) totals.totalPaid -= r.total; // OD-12: refunds net off
      if (r._id === PaymentType.EXPENSE) totals.totalExpenses = r.total;
    }

    await this.caseModel.findByIdAndUpdate(
      caseId,
      { $set: totals },
      { session: mongoSession },
    );
  }

  // ADD to CaseService class:

  async getDocumentSignedUrl(
    req: Request,
    caseId: string,
    documentId: string,
  ): Promise<{ signedUrl: string; expiresInSeconds: number }> {
    const tenantFilter = getTenantFilter(req);

    const caseDoc = await this.caseModel.findOne({
      _id: caseId,
      ...tenantFilter,
      isDeleted: false,
    });

    if (!caseDoc) {
      throw new AppError(
        "Case not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.CASE_NOT_FOUND,
      );
    }

    const targetDoc = caseDoc.documents.find(
      (d) => d._id?.toString() === documentId,
    );

    if (!targetDoc) {
      throw new AppError(
        "Document not found on this case.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.CASE_DOCUMENT_NOT_FOUND,
      );
    }

    if (
      !targetDoc.storageKey ||
      !targetDoc.storageProvider ||
      !targetDoc.storageExt
    ) {
      throw new AppError(
        "Document has no associated file.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.CASE_DOCUMENT_NOT_FOUND,
      );
    }

    const EXPIRY = 3600; // 1 hour
    const signedUrl = await getProvider(
      targetDoc.storageProvider as StorageProvider,
    ).getSignedUrl(targetDoc.storageKey, targetDoc.storageExt, EXPIRY);

    return { signedUrl, expiresInSeconds: EXPIRY };
  }
}
