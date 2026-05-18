import type { Request } from "express";

import type { Document, Model } from "mongoose";
import type { IClient } from "@/models/client.model.js";
import type { IUser } from "@/models/User.model.js";
import { AppError } from "@/utils/AppError.js";
import { HTTPSTATUS } from "@/config/http.js";
import { ErrorCode } from "@/enums/error-code.js";
import { getTenantFilter } from "@/middleware/enforceTenant.js";
import {
  CaseStatus,
  ClientType,
  PaymentType,
  TaskStatus,
  UserRole,
} from "@/enums/index.js";
import type { CreateClientInput, UpdateClientInput } from "./client.schemas.js";
import type { ICase } from "@/models/case.model.js";
import mongoose from "mongoose";
import type { ITask } from "@/models/task.model.js";
import type { IPowerOfAttorney } from "@/models/powerOfAttorney.model.js";
import { Payment } from "@/models/payment.model.js";

// ── Pagination helper type ────────────────────────────────────────────────────

interface PaginationMeta {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

interface ClientDashboardStats {
  totalCases: number;
  activeCases: number;
  wonCases: number;
  totalFees: number;
  totalPaid: number;
  outstandingBalance: number;
  totalPoas: number;
  activePoas: number;
  pendingTasks: number;
}

// ── Population helpers ────────────────────────────────────────────────────────

/** Fields projected for list views — lightweight */
const LIST_POPULATE = [
  { path: "governorate", select: "nameAr nameEn" },
  { path: "assignedLawyer", select: "firstName lastName email" },
] as const;

/** Fields projected for detail/create/update views — includes createdBy */
const DETAIL_POPULATE = [
  { path: "governorate", select: "nameAr nameEn" },
  { path: "assignedLawyer", select: "firstName lastName email" },
  { path: "createdBy", select: "firstName lastName" },
] as const;

// ── Service ───────────────────────────────────────────────────────────────────

export class ClientService {
  constructor(
    private readonly clientModel: Model<IClient>,
    private readonly userModel: Model<IUser>,
    private readonly caseModel: Model<ICase>,
    private readonly taskModel: Model<ITask>,
    private readonly poaModel: Model<IPowerOfAttorney>,
  ) {}

  // ── createClient ───────────────────────────────────────────────────────────

  async createClient(
    req: Request,
    dto: CreateClientInput,
  ): Promise<{ client: IClient }> {
    const tenantFilter = getTenantFilter(req);

    // Validate assignedLawyer exists in the same tenant and has role 'lawyer'
    if (dto.assignedLawyer) {
      const lawyer = await this.userModel.findOne({
        _id: dto.assignedLawyer,
        ...tenantFilter,
        role: UserRole.LAWYER,
        isDeleted: false,
      });
      if (!lawyer) {
        throw new AppError(
          "Assigned lawyer not found or does not have the lawyer role.",
          HTTPSTATUS.NOT_FOUND,
          ErrorCode.USER_NOT_FOUND,
        );
      }
    }

    const cleanDto = Object.fromEntries(
      Object.entries(dto).filter(([, v]) => v !== undefined),
    );

    const client = await this.clientModel.create({
      ...cleanDto,
      tenant: tenantFilter.tenant,
      createdBy: req.user!._id,
    });

    const populated = await this.clientModel
      .findById(client._id)
      .populate(DETAIL_POPULATE as any)
      .lean();

    return { client: populated! };
  }

  // ── listClients ────────────────────────────────────────────────────────────

  async listClients(
    req: Request,
    query: {
      page?: number;
      limit?: number;
      search?: string;
      clientType?: string;
      assignedLawyer?: string;
      governorate?: string;
      isActive?: boolean;
    },
  ): Promise<{ items: IClient[]; pagination: PaginationMeta }> {
    const tenantFilter = getTenantFilter(req);

    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const skip = (page - 1) * limit;

    // Explicit isDeleted: false — belt-and-suspenders alongside the pre('find') hook.
    // countDocuments() does not trigger the hook so the explicit filter is critical here.
    const filter: Record<string, unknown> = {
      tenant: new mongoose.Types.ObjectId(tenantFilter.tenant),
      isDeleted: { $ne: true },
    };

    if (query.clientType) filter["clientType"] = query.clientType;
    if (query.isActive !== undefined) filter["isActive"] = query.isActive;
    if (query.assignedLawyer)
      filter["assignedLawyer"] = new mongoose.Types.ObjectId(
        query.assignedLawyer,
      );
    if (query.governorate)
      filter["governorate"] = new mongoose.Types.ObjectId(query.governorate);

    // Text search — uses compound text index { tenant: 1, fullNameAr: 'text', fullNameEn: 'text' }
    // The tenant equality condition satisfies the index's non-text prefix requirement.
    // TD-17: $text does not support partial-word/infix matching. If that becomes a
    // requirement, evaluate Atlas Search before Sprint 10.
    if (query.search) {
      filter["$text"] = { $search: query.search };
    }

    const [result] = await this.clientModel.aggregate([
      {
        $match: filter,
      },

      // Aggregate case statistics per client
      {
        $lookup: {
          from: "cases",
          let: {
            clientId: "$_id",
            tenantId: "$tenant",
          },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [
                    { $eq: ["$client", "$$clientId"] },
                    { $eq: ["$tenant", "$$tenantId"] },
                    { $ne: ["$isDeleted", true] },
                    {
                      $ne: [
                        "$status",
                        {
                          $or: [
                            CaseStatus.WON,
                            CaseStatus.LOST,
                            CaseStatus.ARCHIVED,
                          ],
                        },
                      ],
                    },
                  ],
                },
              },
            },

            {
              $group: {
                _id: null,

                // Total cases
                casesCount: {
                  $sum: 1,
                },

                // Active cases only
                activeCases: { $sum: 1 },

                totalFees: { $sum: "$totalFees" },
                totalPaid: { $sum: "$totalPaid" },
              },
            },
          ],
          as: "caseStats",
        },
      },

      // Flatten aggregation result
      {
        $addFields: {
          casesCount: {
            $ifNull: [{ $arrayElemAt: ["$caseStats.casesCount", 0] }, 0],
          },

          activeCases: {
            $ifNull: [{ $arrayElemAt: ["$caseStats.activeCases", 0] }, 0],
          },

          dueBalance: {
            $let: {
              vars: {
                fees: {
                  $ifNull: [{ $arrayElemAt: ["$caseStats.totalFees", 0] }, 0],
                },
                paid: {
                  $ifNull: [{ $arrayElemAt: ["$caseStats.totalPaid", 0] }, 0],
                },
              },
              in: {
                $subtract: ["$$fees", "$$paid"],
              },
            },
          },

          ...(query.search && { score: { $meta: "textScore" } }),
        },
      },

      // Remove temporary aggregation field
      {
        $project: {
          caseStats: 0,
        },
      },

      // Sorting
      {
        $sort: query.search ? { score: -1 } : { createdAt: -1 },
      },

      // Pagination + total count
      {
        $facet: {
          items: [{ $skip: skip }, { $limit: limit }],

          totalCount: [{ $count: "count" }],
        },
      },
    ]);

    const items = await this.clientModel.populate(
      result.items,
      LIST_POPULATE as any,
    );

    const total = result.totalCount[0]?.count ?? 0;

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

  // ── getClientById ──────────────────────────────────────────────────────────

  async getClientById(
    req: Request,
    clientId: string,
  ): Promise<{
    client: Omit<IClient, keyof Document> & ClientDashboardStats;
  }> {
    const tenantFilter = getTenantFilter(req);

    // findOne (not findById alone) — enforces tenant scoping.
    // Does NOT apply the isDeleted filter intentionally: FirmAdmin can view
    // soft-deleted clients for audit purposes (§4.12 soft-delete visibility rule).
    const client = await this.clientModel
      .findOne({
        _id: clientId,
        ...tenantFilter,
      })
      .populate(DETAIL_POPULATE as any)
      .lean();

    if (!client) {
      throw new AppError(
        "Client not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.CLIENT_NOT_FOUND,
      );
    }

    // Shared filters
    const caseFilter = {
      tenant: new mongoose.Types.ObjectId(tenantFilter.tenant),
      client: new mongoose.Types.ObjectId(client._id),
      isDeleted: false,
    };

    const poaFilter = {
      tenant: tenantFilter.tenant,
      client: client._id,
      isDeleted: false,
    };

    // Parallel queries
    const [
      totalCases,
      activeCases,
      wonCases,

      pendingTasks,

      totalPoas,
      activePoas,

      financialSummary,
    ] = await Promise.all([
      // CASES
      this.caseModel.find(caseFilter),

      this.caseModel.countDocuments({
        ...caseFilter,
        status: {
          $in: [CaseStatus.ACTIVE, CaseStatus.ADJOURNED],
        },
      }),

      this.caseModel.countDocuments({
        ...caseFilter,
        status: CaseStatus.WON,
      }),

      // TASKS linked to client's cases
      this.taskModel.countDocuments({
        tenant: tenantFilter.tenant,
        isDeleted: false,
        status: {
          $nin: [TaskStatus.COMPLETED, TaskStatus.CANCELLED],
        },
        case: {
          $in: await this.caseModel.find(caseFilter).distinct("_id"),
        },
      }),

      // POAs
      this.poaModel.countDocuments(poaFilter),

      this.poaModel.countDocuments({
        ...poaFilter,
        isActive: true,
      }),

      // FINANCIALS
      Payment.aggregate([
        {
          $match: caseFilter,
        },
        {
          $group: {
            _id: "$type",
            total: { $sum: "$amount" },
          },
        },
      ]),
    ]);

    const { totalFees, totalPaid } = totalCases.reduce(
      (acc, currentCase) => {
        acc.totalFees += currentCase.totalFees ?? 0;
        acc.totalPaid += currentCase.totalPaid ?? 0;

        return acc;
      },
      {
        totalFees: 0,
        totalPaid: 0,
      },
    );

    return {
      client: {
        ...client,

        // Cases
        totalCases: totalCases.length,
        activeCases,
        wonCases,

        // Financials
        totalFees,
        totalPaid,
        outstandingBalance: totalFees - totalPaid,

        // POAs
        totalPoas,
        activePoas,

        // Tasks
        pendingTasks,
      },
    };
  }

  // ── updateClient ───────────────────────────────────────────────────────────

  async updateClient(
    req: Request,
    clientId: string,
    dto: UpdateClientInput,
  ): Promise<{ client: IClient }> {
    const tenantFilter = getTenantFilter(req);

    // findOne bypasses the pre('find') hook — we add isDeleted: false explicitly
    // to prevent updating a soft-deleted record.
    const client = await this.clientModel.findOne({
      _id: clientId,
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

    // Re-validate assignedLawyer if it is being changed
    if (
      dto.assignedLawyer &&
      dto.assignedLawyer !== client.assignedLawyer?.toString()
    ) {
      const lawyer = await this.userModel.findOne({
        _id: dto.assignedLawyer,
        ...tenantFilter,
        role: UserRole.LAWYER,
        isDeleted: false,
      });
      if (!lawyer) {
        throw new AppError(
          "Assigned lawyer not found or does not have the lawyer role.",
          HTTPSTATUS.NOT_FOUND,
          ErrorCode.USER_NOT_FOUND,
        );
      }
    }

    // Object.assign + save() triggers full Mongoose schema validation
    const { clientType, ...safeDto } = dto;

    Object.assign(client, safeDto);
    await client.save();

    const populated = await this.clientModel
      .findById(client._id)
      .populate(DETAIL_POPULATE as any)
      .lean();

    return { client: populated! };
  }

  // ── toggleClientStatus ─────────────────────────────────────────────────────

  async toggleClientStatus(
    req: Request,
    clientId: string,
    isActive: boolean,
  ): Promise<{ client: Pick<IClient, "_id" | "isActive"> }> {
    const tenantFilter = getTenantFilter(req);

    const client = await this.clientModel.findOne({
      _id: clientId,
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

    client.isActive = isActive;
    await client.save();

    return { client: { _id: client._id, isActive: client.isActive } };
  }

  // ── deleteClient ───────────────────────────────────────────────────────────

  async deleteClient(req: Request, clientId: string): Promise<null> {
    const tenantFilter = getTenantFilter(req);

    // findOne bypasses the soft-delete hook — we need to see the document
    // regardless of its isDeleted state to enforce idempotency.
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

    // Idempotency — caller should not know a deleted client existed
    if (client.isDeleted) {
      throw new AppError(
        "Client not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.CLIENT_NOT_FOUND,
      );
    }

    if (this.caseModel) {
      const activeCaseCount = await this.caseModel.countDocuments({
        client: clientId,
        status: {
          $in: [CaseStatus.ACTIVE, CaseStatus.ADJOURNED],
        },
        ...tenantFilter,
        isDeleted: false,
      });

      if (activeCaseCount > 0) {
        throw new AppError(
          `Cannot delete a client with ${activeCaseCount} active or adjourned case(s). Close or transfer all cases first.`,
          HTTPSTATUS.CONFLICT,
          ErrorCode.CLIENT_HAS_ACTIVE_CASES,
        );
      }
    }

    client.isDeleted = true;
    client.deletedAt = new Date();
    client.isActive = false;
    await client.save();

    return null;
  }

  /**
   * getInternalById — cross-module internal accessor for PaymentService and
   * any future module that needs to validate client ownership without
   * importing the Client model directly.
   *
   * CONTRACT (mirrors CaseService.getInternalById):
   *   - Uses findById (bypasses the pre('find') soft-delete hook)
   *   - Returns null for: not-found, wrong-tenant, AND soft-deleted
   *   - Never throws — callers always throw CLIENT_NOT_FOUND themselves
   *   - Cross-tenant existence is never leaked through different error codes
   *   - No population, no signed URLs — raw lean document only
   *
   * Called by:
   *   - (future modules) — e.g. a dedicated client financial summary endpoint
   *
   * Note: PaymentService does NOT call this method in Sprint 7. Payment client
   * validation is handled implicitly — the service verifies dto.client matches
   * case.client, and the case reference has already been validated. This method
   * is added now as clean infrastructure for future modules.
   *
   * @param clientId - The Client._id to look up
   * @param tenantId - Tenant scope for cross-tenant guard
   * @returns        - Lean IClient document or null (never throws)
   */
  async getInternalById(
    clientId: string,
    tenantId: string,
  ): Promise<IClient | null> {
    const client = await this.clientModel.findById(clientId).lean();

    // Not found
    if (!client) return null;

    // Cross-tenant guard — never leak existence to wrong tenant
    if (client.tenant.toString() !== tenantId) return null;

    // Soft-deleted — treat as not found for callers
    if (client.isDeleted) return null;

    return client;
  }
}
