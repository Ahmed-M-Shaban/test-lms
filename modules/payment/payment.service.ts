/**
 * payment.service.ts
 *
 * All business logic for the Accounting Module (Sprint 7).
 *
 * Key architecture rules applied here:
 *   §4.33 — `recordedBy` always from req.user._id, never from body
 *   §4.39 — every amount-changing mutation calls CaseService.updateFinancials()
 *            inside a Mongoose transaction
 *   §4.40 — `type`, `case`, `client` are immutable after creation
 *   §4.41 — invoice numbers auto-generated via generateInvoiceNumber()
 *   §4.42 — Paymob fields are always null in Sprint 7
 *   §4.43 — soft-delete triggers atomic financial recalculation
 *   §4.44 — receipt file: upload-on-create, replace-on-update, explicit-delete
 *   §4.45 — archived cases are immutable to payments (create + amount updates)
 *   §4.26 — receiptSignedUrl generated fresh per request; storage fields stripped
 */

import mongoose from "mongoose";
import type { Request } from "express";
import type { ClientSession, Model, Types } from "mongoose";
import type { IPayment } from "@/models/payment.model.js";
import type { CaseService } from "@/modules/cases/case.service.js";
import { AppError } from "@/utils/AppError.js";
import { HTTPSTATUS } from "@/config/http.js";
import { ErrorCode } from "@/enums/error-code.js";
import { CaseStatus } from "@/enums/case-status.enum.js";
import { PaymentType } from "@/enums/payment-type.enum.js";
import { StorageProvider } from "@/enums/storage-provider.enum.js";
import { getTenantFilter } from "@/middleware/enforceTenant.js";
import { generateInvoiceNumber } from "@/utils/fileNumber.js";
import { getActiveProvider, getProvider } from "@/storage/index.js";
import type {
  CreatePaymentDto,
  UpdatePaymentDto,
  ListPaymentsQueryDto,
  ReportQueryDto,
} from "./payment.schemas.js";
import { PaymobStatus } from "@/enums/index.js";
import { notifyPaymentReceived } from "@/utils/whatsapp.js";
import { Tenant } from "@/models/Tenant.model.js";
import { Client } from "@/models/client.model.js";
import { Case } from "@/models/case.model.js";

// ── Types ─────────────────────────────────────────────────────────────────────

interface PaginationMeta {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

/**
 * PaymentApiResponse — receipt storage fields stripped; receiptSignedUrl added.
 * Storage fields are internal implementation details and must never reach the client.
 */
export type PaymentApiResponse = Omit<
  IPayment,
  "receiptStorageKey" | "receiptStorageProvider"
> & { receiptSignedUrl: string | null };

/** Summary bucket returned by the report aggregation */
interface ReportBucket {
  _id: string;
  total: number;
  count: number;
}

// ── Populate helpers ──────────────────────────────────────────────────────────

const LIST_POPULATE = [
  { path: "case", select: "internalFileNumber caseSubject" },
  { path: "client", select: "fullNameAr fullNameEn" },
  { path: "recordedBy", select: "firstName lastName" },
] as const;

// ── Service ───────────────────────────────────────────────────────────────────

export class PaymentService {
  constructor(
    private readonly paymentModel: Model<IPayment>,
    private readonly caseService: CaseService,
  ) {}

  // ── Private: response transformation ─────────────────────────────────────

  /**
   * toApiResponse — strips receipt storage fields and generates a fresh signed URL.
   *
   * Why signed URL is generated here (not in controller):
   *   - Service owns the storage abstraction
   *   - Controllers must remain zero-logic
   *   - All paths (create, get, update, list) go through this helper
   */
  private async toApiResponse(payment: IPayment): Promise<PaymentApiResponse> {
    let receiptSignedUrl: string | null = null;

    if (
      payment.receiptStorageKey &&
      payment.receiptStorageProvider &&
      payment.receiptStorageExt
    ) {
      try {
        receiptSignedUrl = await getProvider(
          payment.receiptStorageProvider as StorageProvider,
        ).getSignedUrl(payment.receiptStorageKey, payment.receiptStorageExt);
      } catch (err) {
        console.warn(
          `[PaymentService] Failed to generate signed URL for payment ${payment._id}:`,
          err,
        );
      }
    }

    const paymentObj = payment as any;
    const {
      receiptStorageKey: _k,
      receiptStorageExt: _e,
      receiptStorageProvider: _p,
      ...rest
    } = paymentObj;

    return { ...rest, receiptSignedUrl };
  }

  private async toApiResponseArray(
    payments: IPayment[],
  ): Promise<PaymentApiResponse[]> {
    return Promise.all(payments.map((p) => this.toApiResponse(p)));
  }

  // ── Private: receipt upload helper ────────────────────────────────────────

  /**
   * Uploads a receipt file and returns the three storage fields.
   * Called from createPayment and updatePayment.
   */
  private async uploadReceipt(
    file: Express.Multer.File,
    tenantId: string,
    caseId: string,
  ): Promise<{
    receiptStorageKey: string;
    receiptStorageExt: string;
    receiptStorageProvider: StorageProvider;
  }> {
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_");
    const storageKey = `payment-receipts/${tenantId}/${caseId}/${Date.now()}-${safeName}`;

    const uploadResult = await getActiveProvider().upload(
      file.buffer,
      storageKey,
      file.mimetype,
    );

    return {
      receiptStorageKey: uploadResult.storageKey,
      receiptStorageExt: uploadResult.storageExt,
      receiptStorageProvider: uploadResult.provider,
    };
  }

  // ── Private: best-effort receipt deletion from storage ────────────────────

  /**
   * Best-effort physical file deletion — logs on failure but never throws.
   * Architecture rule: storage failure must NOT fail the HTTP response.
   */
  private deleteReceiptFromStorage(payment: IPayment): void {
    if (
      payment.receiptStorageKey &&
      payment.receiptStorageProvider &&
      payment.receiptStorageExt
    ) {
      getProvider(payment.receiptStorageProvider as StorageProvider)
        .delete(payment.receiptStorageKey, payment.receiptStorageExt)
        .catch((err) =>
          console.warn(
            `[PaymentService] Storage delete failed for key "${payment.receiptStorageKey}" (TD-33):`,
            err,
          ),
        );
    }
  }

  // ── Private: case validation ───────────────────────────────────────────────

  /**
   * Validates a case for payment operations.
   * Throws on: not-found, archived (§4.45), client mismatch (§4.40).
   *
   * @param caseId    - The Case._id from the DTO
   * @param clientId  - The Client._id from the DTO — must match case.client
   * @param tenantId  - Tenant scope
   * @param checkArchived - Pass false for non-amount updates on archived cases (§4.45)
   */
  private async validateCaseForPayment(
    caseId: string,
    clientId: string,
    tenantId: string,
    checkArchived: boolean = true,
  ): Promise<void> {
    const caseDoc = await this.caseService.getInternalById(caseId, tenantId);

    if (!caseDoc) {
      throw new AppError(
        "القضية غير موجودة.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.CASE_NOT_FOUND,
      );
    }

    if (checkArchived && caseDoc.status === CaseStatus.ARCHIVED) {
      throw new AppError(
        "لا يمكن إضافة دفعات لقضية مؤرشفة.",
        HTTPSTATUS.UNPROCESSABLE_ENTITY,
        ErrorCode.PAYMENT_CASE_ARCHIVED,
      );
    }

    // dto.client must match case.client to prevent cross-client payment recording
    if (caseDoc.client.toString() !== clientId) {
      throw new AppError(
        "العميل المحدد لا يتطابق مع عميل القضية.",
        HTTPSTATUS.UNPROCESSABLE_ENTITY,
        ErrorCode.PAYMENT_CASE_MISMATCH,
      );
    }
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // PUBLIC SERVICE METHODS
  // ─────────────────────────────────────────────────────────────────────────────

  // ── createPayment ──────────────────────────────────────────────────────────

  /**
   * Creates a payment record, generates the invoice number, optionally uploads
   * a receipt, and recalculates the parent case's financial totals — all within
   * a single Mongoose transaction.
   *
   * Steps (§8.1 of Sprint 7 handoff):
   *   1. Validate case exists, is not archived, and client matches
   *   2. Upload receipt file (if provided) — outside transaction (network I/O)
   *   3. Open transaction
   *   4. Generate invoice number (atomic counter increment)
   *   5. Create Payment document
   *   6. Recalculate case financials
   *   7. Commit
   */
  async createPayment(
    req: Request,
    dto: CreatePaymentDto,
    file: Express.Multer.File | undefined,
  ): Promise<{ payment: PaymentApiResponse }> {
    const tenantFilter = getTenantFilter(req);
    const tenantId = tenantFilter.tenant;

    // Step 1 — validate case and client (before transaction — read-only)
    await this.validateCaseForPayment(dto.case, dto.client, tenantId, true);

    // Step 2 — upload receipt BEFORE transaction (avoids holding TX open during network I/O)
    let receiptFields: {
      receiptStorageKey: string | null;
      receiptStorageExt: string | null;
      receiptStorageProvider: StorageProvider | null;
    } = {
      receiptStorageKey: null,
      receiptStorageExt: null,
      receiptStorageProvider: null,
    };

    if (file) {
      try {
        const uploaded = await this.uploadReceipt(file, tenantId, dto.case);
        receiptFields = uploaded;
      } catch (uploadErr) {
        // Upload failed before transaction — safe to rethrow immediately
        throw uploadErr;
      }
    }

    // Step 3–7 — transaction
    const dbSession = await mongoose.startSession();
    dbSession.startTransaction();

    let payment: IPayment;

    try {
      // Step 4 — invoice number
      const invoiceNumber = await generateInvoiceNumber(tenantId, dbSession);

      // Step 5 — create payment
      const [created] = await this.paymentModel.create(
        [
          {
            tenant: tenantId,
            case: dto.case,
            client: dto.client,
            type: dto.type,
            amount: dto.amount,
            currency: dto.currency ?? "EGP",
            description: dto.description,
            paymentMethod: dto.paymentMethod,
            paymentDate: dto.paymentDate,
            invoiceNumber,
            // Receipt storage (§4.44)
            ...receiptFields,
            // Paymob scaffold — always null in Sprint 7 (§4.42)
            paymobOrderId: null,
            paymobTransactionId: null,
            paymobStatus: null,
            // Audit (§4.33)
            recordedBy: req.user!._id,
          },
        ],
        { session: dbSession },
      );

      // Step 6 — recalculate case financials (§4.39)
      await this.caseService.updateFinancials(dto.case, tenantId, dbSession);

      // Step 7 — commit
      await dbSession.commitTransaction();
      payment = created!;

      // ── WhatsApp payment received notification (§12 trigger map) ─────────────
      // Only fires for PaymentType.PaymentReceived — not for fee/expense/refund.
      // Fire-and-forget — outside the transaction, never throws (§4.60).
      if (dto.type === PaymentType.PAYMENT_RECEIVED) {
        (async () => {
          try {
            const tenantDoc = await Tenant.findById(tenantId)
              .select("settings")
              .lean();

            if (tenantDoc?.settings?.whatsappEnabled) {
              const clientDoc = await Client.findById(dto.client)
                .select("fullNameAr phone")
                .lean();

              const caseDoc = await Case.findById(dto.case)
                .select("internalFileNumber")
                .lean();

              if (clientDoc?.phone && caseDoc) {
                notifyPaymentReceived({
                  clientPhone: clientDoc.phone,
                  clientName: clientDoc.fullNameAr,
                  amount: dto.amount,
                  caseFileNumber: caseDoc.internalFileNumber,
                  invoiceNumber: invoiceNumber,
                }).catch((err) =>
                  console.error(
                    "[WhatsApp] payment_received_confirmation failed:",
                    err,
                  ),
                );
              }
            }
          } catch (err) {
            console.error(
              "[PaymentService.createPayment] WhatsApp gate check failed (non-fatal):",
              err,
            );
          }
        })();
      }
    } catch (err) {
      await dbSession.abortTransaction();

      // If DB failed but file was already uploaded, attempt orphan cleanup
      if (
        receiptFields.receiptStorageKey &&
        receiptFields.receiptStorageProvider &&
        receiptFields.receiptStorageExt
      ) {
        getProvider(receiptFields.receiptStorageProvider)
          .delete(
            receiptFields.receiptStorageKey,
            receiptFields.receiptStorageExt,
          )
          .catch((e) =>
            console.warn(
              "[PaymentService.createPayment] Orphan receipt cleanup failed:",
              e,
            ),
          );
      }

      throw err;
    } finally {
      dbSession.endSession();
    }

    const populated = await this.paymentModel
      .findById(payment._id)
      .populate(LIST_POPULATE as any)
      .lean();

    return { payment: await this.toApiResponse(populated!) };
  }

  // ── listPayments ───────────────────────────────────────────────────────────

  async listPayments(
    req: Request,
    query: ListPaymentsQueryDto,
  ): Promise<{ items: PaymentApiResponse[]; pagination: PaginationMeta }> {
    const tenantFilter = getTenantFilter(req);

    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const skip = (page - 1) * limit;

    // countDocuments does not trigger pre('find') — isDeleted: false is explicit
    const filter: Record<string, unknown> = {
      ...tenantFilter,
      isDeleted: false,
    };

    if (query.case) filter["case"] = query.case;
    if (query.client) filter["client"] = query.client;
    if (query.type) filter["type"] = query.type;
    if (query.paymentMethod) filter["paymentMethod"] = query.paymentMethod;

    if (query.from || query.to) {
      const dateFilter: Record<string, Date> = {};
      if (query.from) dateFilter["$gte"] = query.from;
      if (query.to) dateFilter["$lte"] = query.to;
      filter["paymentDate"] = dateFilter;
    }

    if (query.search) {
      const rx = new RegExp(query.search, "i");
      filter["$or"] = [{ description: rx }, { invoiceNumber: rx }];
    }

    const [items, total] = await Promise.all([
      this.paymentModel
        .find(filter)
        .populate(LIST_POPULATE as any)
        .sort({ paymentDate: -1, createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      this.paymentModel.countDocuments(filter),
    ]);

    return {
      items: await this.toApiResponseArray(items),
      pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  // ── getPaymentById ─────────────────────────────────────────────────────────

  async getPaymentById(
    req: Request,
    paymentId: string,
  ): Promise<{ payment: PaymentApiResponse }> {
    const tenantFilter = getTenantFilter(req);

    // findOne bypasses the pre('find') soft-delete hook — intentional (audit access)
    const payment = await this.paymentModel
      .findOne({ _id: paymentId, ...tenantFilter })
      .populate(LIST_POPULATE as any)
      .lean();

    if (!payment) {
      throw new AppError(
        "الدفعة غير موجودة.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.PAYMENT_NOT_FOUND,
      );
    }

    return { payment: await this.toApiResponse(payment) };
  }

  // ── updatePayment ──────────────────────────────────────────────────────────

  /**
   * Updates a non-deleted payment.
   *
   * If `amount` changes → runs inside a transaction with financial recalculation.
   * If only metadata fields change (description, paymentDate, etc.) → no transaction needed.
   *
   * Immutable fields (§4.40): type, case, client — stripped defensively.
   * Receipt replacement (§4.44): upload new first, best-effort delete old.
   */
  async updatePayment(
    req: Request,
    paymentId: string,
    dto: UpdatePaymentDto,
    file: Express.Multer.File | undefined,
  ): Promise<{ payment: PaymentApiResponse }> {
    const tenantFilter = getTenantFilter(req);
    const tenantId = tenantFilter.tenant;

    // findOne bypasses hook — add isDeleted: false explicitly
    const payment = await this.paymentModel.findOne({
      _id: paymentId,
      ...tenantFilter,
      isDeleted: false,
    });

    if (!payment) {
      throw new AppError(
        "الدفعة غير موجودة.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.PAYMENT_NOT_FOUND,
      );
    }

    // Strip immutable fields defensively (§4.40)
    const updates = { ...dto } as any;
    delete updates.type;
    delete updates.case;
    delete updates.client;

    const amountChanging =
      updates.amount !== undefined && updates.amount !== payment.amount;

    // If case is archived and amount is changing, block the update (§4.45)
    if (amountChanging) {
      const caseDoc = await this.caseService.getInternalById(
        payment.case.toString(),
        tenantId,
      );
      if (caseDoc && caseDoc.status === CaseStatus.ARCHIVED) {
        throw new AppError(
          "لا يمكن تعديل مبلغ دفعة مرتبطة بقضية مؤرشفة.",
          HTTPSTATUS.UNPROCESSABLE_ENTITY,
          ErrorCode.PAYMENT_CASE_ARCHIVED,
        );
      }
    }

    // Handle receipt file replacement (§4.44)
    // Upload new file BEFORE transaction (network I/O outside TX)
    if (file) {
      const newReceiptFields = await this.uploadReceipt(
        file,
        tenantId,
        payment.case.toString(),
      );

      // Best-effort delete old receipt from storage
      this.deleteReceiptFromStorage(payment);

      // Stage the new storage fields for assignment
      Object.assign(updates, newReceiptFields);
    }

    if (amountChanging) {
      // Amount changed → transaction required for atomic financial recalculation
      const dbSession = await mongoose.startSession();
      dbSession.startTransaction();

      try {
        Object.assign(payment, updates);
        await payment.save({ session: dbSession });

        await this.caseService.updateFinancials(
          payment.case.toString(),
          tenantId,
          dbSession,
        );

        await dbSession.commitTransaction();
      } catch (err) {
        await dbSession.abortTransaction();
        throw err;
      } finally {
        dbSession.endSession();
      }
    } else {
      // No amount change → simple save, no transaction needed
      Object.assign(payment, updates);
      await payment.save();
    }

    const populated = await this.paymentModel
      .findById(payment._id)
      .populate(LIST_POPULATE as any)
      .lean();

    return { payment: await this.toApiResponse(populated!) };
  }

  // ── softDeletePayment ──────────────────────────────────────────────────────

  /**
   * Soft-deletes a payment and atomically recalculates case financials (§4.43).
   * The deleted payment is excluded from the aggregation (isDeleted: false filter).
   * The payment remains visible via getPaymentById for audit purposes.
   */
  async softDeletePayment(req: Request, paymentId: string): Promise<void> {
    const tenantFilter = getTenantFilter(req);
    const tenantId = tenantFilter.tenant;

    const payment = await this.paymentModel.findOne({
      _id: paymentId,
      ...tenantFilter,
    });

    if (!payment) {
      throw new AppError(
        "الدفعة غير موجودة.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.PAYMENT_NOT_FOUND,
      );
    }

    if (payment.isDeleted) {
      throw new AppError(
        "الدفعة محذوفة بالفعل.",
        HTTPSTATUS.CONFLICT,
        ErrorCode.PAYMENT_ALREADY_DELETED,
      );
    }

    const caseId = payment.case.toString();

    const dbSession = await mongoose.startSession();
    dbSession.startTransaction();

    try {
      payment.isDeleted = true;
      payment.deletedAt = new Date();
      payment.isActive = false;
      await payment.save({ session: dbSession });

      // Recalculate — the aggregation already excludes isDeleted: true docs
      await this.caseService.updateFinancials(caseId, tenantId, dbSession);

      await dbSession.commitTransaction();
    } catch (err) {
      await dbSession.abortTransaction();
      throw err;
    } finally {
      dbSession.endSession();
    }
  }

  // ── removeReceipt ──────────────────────────────────────────────────────────

  /**
   * Removes the uploaded receipt from a payment without deleting the payment itself.
   * Sets all three receipt storage fields to null and best-effort deletes the file.
   *
   * Unlike soft-delete, receipt removal does not affect financial totals —
   * the amount has not changed.
   */
  async removeReceipt(
    req: Request,
    paymentId: string,
  ): Promise<{ payment: PaymentApiResponse }> {
    const tenantFilter = getTenantFilter(req);

    const payment = await this.paymentModel.findOne({
      _id: paymentId,
      ...tenantFilter,
      isDeleted: false,
    });

    if (!payment) {
      throw new AppError(
        "الدفعة غير موجودة.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.PAYMENT_NOT_FOUND,
      );
    }

    if (!payment.receiptStorageKey) {
      throw new AppError(
        "لا يوجد إيصال مرفق بهذه الدفعة.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.PAYMENT_RECEIPT_NOT_FOUND,
      );
    }

    // Best-effort delete from storage BEFORE clearing DB fields
    this.deleteReceiptFromStorage(payment);

    payment.receiptStorageKey = null;
    payment.receiptStorageExt = null;
    payment.receiptStorageProvider = null;
    await payment.save();

    const populated = await this.paymentModel
      .findById(payment._id)
      .populate(LIST_POPULATE as any)
      .lean();

    return { payment: await this.toApiResponse(populated!) };
  }

  // ── listPaymentsByCase ─────────────────────────────────────────────────────

  /**
   * Returns paginated payments for a specific case.
   * Used by the nested GET /cases/:caseId/payments endpoint.
   * Validates the case belongs to the tenant via CaseService.getInternalById().
   */
  async listPaymentsByCase(
    req: Request,
    caseId: string,
    query: ListPaymentsQueryDto,
  ): Promise<{ items: PaymentApiResponse[]; pagination: PaginationMeta }> {
    const tenantFilter = getTenantFilter(req);

    const caseDoc = await this.caseService.getInternalById(
      caseId,
      tenantFilter.tenant,
    );
    if (!caseDoc) {
      throw new AppError(
        "القضية غير موجودة.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.CASE_NOT_FOUND,
      );
    }

    return this.listPayments(req, { ...query, case: caseId });
  }

  // ── getCaseFinancials ──────────────────────────────────────────────────────

  /**
   * Returns the denormalized financial summary from the Case document plus the
   * last 5 payments for that case.
   *
   * Uses the denormalized totals from Case (maintained by updateFinancials)
   * rather than re-aggregating — fast and consistent.
   *
   * Custom response envelope per §4.32 — NOT paginated.
   */
  async getCaseFinancials(
    req: Request,
    caseId: string,
  ): Promise<{
    case: { id: string; internalFileNumber: string; caseSubject: string };
    summary: {
      totalFees: number;
      totalPaid: number;
      totalExpenses: number;
      netBalance: number;
    };
    recentPayments: PaymentApiResponse[];
  }> {
    const tenantFilter = getTenantFilter(req);

    const caseDoc = await this.caseService.getInternalById(
      caseId,
      tenantFilter.tenant,
    );
    if (!caseDoc) {
      throw new AppError(
        "القضية غير موجودة.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.CASE_NOT_FOUND,
      );
    }

    // Last 5 payments for this case — no pagination (§4.32)
    const recentPayments = await this.paymentModel
      .find({ tenant: tenantFilter.tenant, case: caseId, isDeleted: false })
      .populate(LIST_POPULATE as any)
      .sort({ paymentDate: -1, createdAt: -1 })
      .limit(5)
      .lean();

    const totalFees = caseDoc.totalFees ?? 0;
    const totalPaid = caseDoc.totalPaid ?? 0;
    const totalExpenses = caseDoc.totalExpenses ?? 0;

    return {
      case: {
        id: caseDoc._id.toString(),
        internalFileNumber: caseDoc.internalFileNumber,
        caseSubject: caseDoc.caseSubject,
      },
      summary: {
        totalFees,
        totalPaid,
        totalExpenses,
        netBalance: totalFees - totalPaid, // what the client still owes
      },
      recentPayments: await this.toApiResponseArray(recentPayments),
    };
  }

  // ── getReportSummary ───────────────────────────────────────────────────────

  /**
   * Tenant-wide financial aggregation — no pagination, custom envelope (§4.32).
   *
   * TD-35: If no date range is provided, this runs against the full payments
   * collection. Consider enforcing a max look-back window before Sprint 10.
   */
  async getReportSummary(
    req: Request,
    query: ReportQueryDto,
  ): Promise<{
    period: { from: string | null; to: string | null };
    totals: {
      fees: number;
      received: number;
      expenses: number;
      refunds: number;
      netBalance: number;
    };
    counts: {
      fees: number;
      received: number;
      expenses: number;
      refunds: number;
    };
  }> {
    const tenantFilter = getTenantFilter(req);

    const matchStage: Record<string, unknown> = {
      tenant: new mongoose.Types.ObjectId(tenantFilter.tenant),
      isDeleted: false,
    };

    if (query.from || query.to) {
      const dateFilter: Record<string, Date> = {};
      if (query.from) dateFilter["$gte"] = query.from;
      if (query.to) dateFilter["$lte"] = query.to;
      matchStage["paymentDate"] = dateFilter;
    }

    if (query.type) {
      matchStage["type"] = query.type;
    }

    // Warn when running without date bounds (TD-35)
    if (!query.from && !query.to) {
      console.warn(
        "[PaymentService.getReportSummary] Running without date range — full collection scan (TD-35). " +
          "Consider enforcing a max look-back window before Sprint 10.",
      );
    }

    const buckets: ReportBucket[] = await this.paymentModel.aggregate([
      { $match: matchStage },
      {
        $group: {
          _id: "$type",
          total: { $sum: "$amount" },
          count: { $sum: 1 },
        },
      },
    ]);

    // Map buckets to named totals
    const byType = new Map(buckets.map((b) => [b._id, b]));

    const fees = byType.get(PaymentType.FEE)?.total ?? 0;
    const received = byType.get(PaymentType.PAYMENT_RECEIVED)?.total ?? 0;
    const expenses = byType.get(PaymentType.EXPENSE)?.total ?? 0;
    const refunds = byType.get(PaymentType.REFUND)?.total ?? 0;

    const feesCount = byType.get(PaymentType.FEE)?.count ?? 0;
    const receivedCount = byType.get(PaymentType.PAYMENT_RECEIVED)?.count ?? 0;
    const expensesCount = byType.get(PaymentType.EXPENSE)?.count ?? 0;
    const refundsCount = byType.get(PaymentType.REFUND)?.count ?? 0;

    return {
      period: {
        from: query.from ? new Date(query.from).toISOString() : null,
        to: query.to ? new Date(query.to).toISOString() : null,
      },
      totals: {
        fees,
        received,
        expenses,
        refunds,
        // Net balance: what has been charged minus what has actually been received (net of refunds)
        netBalance: fees - (received - refunds),
      },
      counts: {
        fees: feesCount,
        received: receivedCount,
        expenses: expensesCount,
        refunds: refundsCount,
      },
    };
  }

  // ── applyPaymobWebhook — INTERNAL METHOD ───────────────────────────────────
  //
  // Called exclusively by WebhookController.handlePaymob().
  // NOT exposed via any public HTTP route.
  //
  // Architecture rules:
  //   §4.57 — Single-document write; no transaction needed.
  //   §4.57 — Idempotent: already-Success payments are skipped silently.
  //   §4.42 — paymobOrderId, paymobTransactionId, paymobStatus are ONLY
  //            written here — never via the public PATCH /payments/:id endpoint.

  /**
   * Applies a Paymob webhook transaction result to the matching Payment document.
   *
   * @param paymobOrderId       - The Paymob order ID (from webhook body.obj.order.id)
   * @param status              - Resolved PaymobStatus (from resolvePaymobStatus())
   * @param paymobTransactionId - The Paymob transaction ID (from webhook body.obj.id)
   */
  async applyPaymobWebhook(
    paymobOrderId: string,
    status: PaymobStatus,
    paymobTransactionId: string,
  ): Promise<void> {
    // Lookup by paymobOrderId — no tenant scoping needed here (webhook is platform-level)
    const payment = await this.paymentModel.findOne({ paymobOrderId });

    if (!payment) {
      // Paymob may fire webhooks for orders we have no record of (test orders, etc.)
      // Log and return silently — idempotent behavior
      console.warn(
        `[PaymentService.applyPaymobWebhook] No payment found for paymobOrderId="${paymobOrderId}" — ignoring.`,
      );
      return;
    }

    // Idempotency guard: if already marked Success, skip to prevent double-processing
    if (
      payment.paymobStatus === PaymobStatus.Success &&
      status === PaymobStatus.Success
    ) {
      console.info(
        `[PaymentService.applyPaymobWebhook] Payment ${payment._id} already has status=Success — skipping.`,
      );
      return;
    }

    // Apply the update — plain single-document save, no transaction (§4.57)
    payment.paymobStatus = status;
    payment.paymobTransactionId = paymobTransactionId;
    await payment.save();

    console.info(
      `[PaymentService.applyPaymobWebhook] Payment ${payment._id} updated → paymobStatus="${status}" transactionId="${paymobTransactionId}"`,
    );
  }
}
