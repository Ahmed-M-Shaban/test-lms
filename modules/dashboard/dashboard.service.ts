import type { Request } from "express";
import type { Model } from "mongoose";

import { AppError } from "@/utils/AppError.js";
import { HTTPSTATUS } from "@/config/http.js";
import { ErrorCode } from "@/enums/error-code.js";
import { getTenantFilter } from "@/middleware/enforceTenant.js";
import type { ICase } from "@/models/case.model.js";
import type { ISession } from "@/models/session.model.js";
import type { ITask } from "@/models/task.model.js";
import type { IClient } from "@/models/client.model.js";
import mongoose, { Types } from "mongoose";
import type { IPayment } from "@/models/payment.model.js";
import { getDayBoundariesUTC, getWeekBoundariesUTC } from "@/utils/date.js";
import { PaymentType, TaskStatus, UserRole } from "@/enums/index.js";

// ── Pagination helper type ────────────────────────────────────────────────────

interface PaginationMeta {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

interface IStats {
  activeCases: number;
  activeCasesChange: number;
  sessionsThisWeek: number;
  sessionsToday: number;
  overdueTasks: number;
  pendingTasks: number;
  outstandingBalance: number;
  collectedThisMonth: number;
  totalClients: number;
  newClientsThisMonth: number;
  closedCases: number;
  taskCompletionRate: number;
}

interface IActivity {
  _id: string;
  type: string;
  description: string;
  performedBy: {
    firstName: string;
    lastName: string;
  };
  targetLabel: string;
  createdAt: string;
}

interface IFinancials {
  month: string;
  collected: number;
  fees: number;
  expenses: number;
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

const UPCOMING_POPULATE = [
  {
    path: "case",
    select: "internalFileNumber caseSubject client",
    populate: {
      path: "client",
      select: "fullNameAr",
    },
  },
  { path: "court", select: "nameAr" },
  { path: "department", select: "nameAr" },
] as const;

// ── Service ───────────────────────────────────────────────────────────────────

export class DashboardService {
  constructor(
    private readonly caseModel: Model<ICase>,
    private readonly sessionModel: Model<ISession>,
    private readonly taskModel: Model<ITask>,
    private readonly paymentModel: Model<IPayment>,
    private readonly clientModel: Model<IClient>,
  ) {}

  // ── listClients ────────────────────────────────────────────────────────────

  async tenantDashboardStats(req: Request): Promise<IStats> {
    const tenantFilter = getTenantFilter(req);
    const firmAdmin = req.user?.role === UserRole.FIRM_ADMIN;
    const now = new Date();
    const oneMonthAgo = new Date();
    oneMonthAgo.setDate(oneMonthAgo.getDate() - 30);
    const { start: weekStart, end: weekEnd } = getWeekBoundariesUTC(now);
    const { start: dayStart, end: dayEnd } = getDayBoundariesUTC(now);
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const startOfNextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);

    const activeCases = await this.caseModel.countDocuments({
      ...(firmAdmin
        ? tenantFilter
        : {
            $or: [
              { responsibleLawyer: req.user!._id },
              { assignedLawyers: { $in: [req.user!._id] } },
            ],
          }),
      closedAt: null,
      isDeleted: false,
    });
    const activeCasesChange = await this.caseModel.countDocuments({
      ...(firmAdmin
        ? tenantFilter
        : {
            $or: [
              { responsibleLawyer: req.user!._id },
              { assignedLawyers: { $in: [req.user!._id] } },
            ],
          }),
      closedAt: null,
      isDeleted: false,
      filingDate: {
        $gte: oneMonthAgo,
      },
    });
    const sessionsThisWeek = await this.sessionModel.countDocuments({
      ...(firmAdmin
        ? { tenant: new mongoose.Types.ObjectId(tenantFilter.tenant) }
        : {
            createdBy: new mongoose.Types.ObjectId(req.user!._id),
          }),
      isDeleted: false,
      $or: [
        {
          hearingDate: { $gte: weekStart, $lte: weekEnd },
        },
        {
          nextHearingDate: { $gte: weekStart, $lte: weekEnd },
        },
      ],
    });
    const sessionsToday = await this.sessionModel.countDocuments({
      ...(firmAdmin
        ? tenantFilter
        : {
            createdBy: req.user!._id,
          }),
      isDeleted: false,
      hearingDate: { $gte: dayStart, $lte: dayEnd },
    });
    const overdueTasks = await this.taskModel.countDocuments({
      ...(firmAdmin
        ? tenantFilter
        : {
            $or: [{ assignedTo: req.user!._id }, { assignedBy: req.user!._id }],
          }),

      isDeleted: false,

      dueDate: {
        $ne: null,
        $lt: now,
      },

      status: {
        $ne: TaskStatus.COMPLETED,
      },
    });
    const pendingTasks = await this.taskModel.countDocuments({
      ...(firmAdmin
        ? tenantFilter
        : {
            $or: [{ assignedTo: req.user!._id }, { assignedBy: req.user!._id }],
          }),
      isDeleted: false,
      status: TaskStatus.PENDING,
    });
    const outstandingResult =
      firmAdmin &&
      (await this.paymentModel.aggregate([
        {
          $match: {
            ...tenantFilter,
            isDeleted: false,
            isActive: true,
          },
        },

        {
          $group: {
            _id: null,

            totalFees: {
              $sum: {
                $cond: [{ $eq: ["$type", PaymentType.FEE] }, "$amount", 0],
              },
            },

            totalPayments: {
              $sum: {
                $cond: [
                  { $eq: ["$type", PaymentType.PAYMENT_RECEIVED] },
                  "$amount",
                  0,
                ],
              },
            },

            totalRefunds: {
              $sum: {
                $cond: [{ $eq: ["$type", PaymentType.REFUND] }, "$amount", 0],
              },
            },
          },
        },

        {
          $project: {
            _id: 0,

            outstandingBalance: {
              $subtract: [
                "$totalFees",
                {
                  $subtract: ["$totalPayments", "$totalRefunds"],
                },
              ],
            },
          },
        },
      ]));
    // Outstanding = Fees - Payments + Refunds;
    const outstandingBalance = outstandingResult
      ? outstandingResult[0]?.outstandingBalance
      : 0;
    const collectedResult =
      firmAdmin &&
      (await this.paymentModel.aggregate([
        {
          $match: {
            ...tenantFilter,

            isDeleted: false,
            isActive: true,

            type: PaymentType.PAYMENT_RECEIVED,

            paymentDate: {
              $gte: startOfMonth,
              $lt: startOfNextMonth,
            },
          },
        },

        {
          $group: {
            _id: null,
            totalCollected: {
              $sum: "$amount",
            },
          },
        },
      ]));
    const collectedThisMonth = collectedResult
      ? collectedResult[0]?.totalCollected
      : 0;
    const totalClients = await this.clientModel.countDocuments({
      ...tenantFilter,
      isDeleted: false,
      isActive: true,
    });
    const newClientsThisMonth = await this.clientModel.countDocuments({
      ...tenantFilter,
      isDeleted: false,
      createdAt: {
        $gte: startOfMonth,
      },
    });
    const closedCases = await this.caseModel.countDocuments({
      ...tenantFilter,
      isDeleted: false,
      closedAt: { $ne: null },
    });
    const taskStats = await this.taskModel.aggregate([
      {
        $match: {
          tenant: new mongoose.Types.ObjectId(tenantFilter.tenant),
          isDeleted: false,
        },
      },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          completed: {
            $sum: {
              $cond: [{ $eq: ["$status", TaskStatus.COMPLETED] }, 1, 0],
            },
          },
        },
      },
    ]);

    const totalTasks = taskStats[0]?.total || 0;
    const completedTasks = taskStats[0]?.completed || 0;
    const taskCompletionRate =
      totalTasks === 0 ? 0 : (completedTasks / totalTasks) * 100;

    return {
      activeCases,
      activeCasesChange,
      sessionsThisWeek,
      sessionsToday,
      overdueTasks,
      pendingTasks,
      outstandingBalance,
      collectedThisMonth,
      totalClients,
      newClientsThisMonth,
      closedCases,
      taskCompletionRate,
    };
  }

  async tenantDashboardUpcomingSessions(req: Request): Promise<ISession[]> {
    const tenantFilter = getTenantFilter(req);
    const firmAdmin = req.user?.role === UserRole.FIRM_ADMIN;
    const now = new Date();
    const { start: weekStart, end: weekEnd } = getWeekBoundariesUTC(now);

    const upcomingSessionsThisWeek = await this.sessionModel
      .find({
        ...(firmAdmin
          ? { tenant: tenantFilter.tenant }
          : {
              createdBy: req.user!._id,
            }),
        isDeleted: false,
        $or: [
          {
            hearingDate: { $gte: weekStart, $lte: weekEnd },
          },
          {
            nextHearingDate: { $gte: weekStart, $lte: weekEnd },
          },
        ],
      })
      .populate(UPCOMING_POPULATE as any);

    return upcomingSessionsThisWeek;
  }

  async tenantDashboardOverdueTasks(req: Request): Promise<ITask[]> {
    const tenantFilter = getTenantFilter(req);
    const firmAdmin = req.user?.role === UserRole.FIRM_ADMIN;
    const now = new Date();

    const overdueTasks = await this.taskModel.aggregate([
      {
        $match: {
          ...(firmAdmin
            ? { tenant: new mongoose.Types.ObjectId(tenantFilter.tenant) }
            : {
                $or: [
                  { assignedTo: new mongoose.Types.ObjectId(req.user!._id) },
                  { assignedBy: new mongoose.Types.ObjectId(req.user!._id) },
                ],
              }),

          isDeleted: false,

          completedAt: null,

          dueDate: {
            $ne: null,
            $lt: now,
          },
        },
      },

      // Populate case
      {
        $lookup: {
          from: "cases",
          localField: "case",
          foreignField: "_id",
          as: "case",
        },
      },

      {
        $unwind: {
          path: "$case",
          preserveNullAndEmptyArrays: true,
        },
      },

      // Populate assigned user
      {
        $lookup: {
          from: "users",
          localField: "assignedTo",
          foreignField: "_id",
          as: "assignedTo",
        },
      },

      {
        $unwind: "$assignedTo",
      },

      // Calculate overdue days
      {
        $addFields: {
          daysOverdue: {
            $floor: {
              $divide: [
                {
                  $subtract: [now, "$dueDate"],
                },
                1000 * 60 * 60 * 24,
              ],
            },
          },
        },
      },

      // Final shape
      {
        $project: {
          _id: 1,
          title: 1,
          priority: 1,
          dueDate: 1,
          daysOverdue: 1,

          case: {
            $cond: [
              { $ifNull: ["$case._id", false] },
              {
                _id: "$case._id",
                internalFileNumber: "$case.internalFileNumber",
              },
              null,
            ],
          },

          assignedTo: {
            _id: "$assignedTo._id",
            firstName: "$assignedTo.firstName",
            lastName: "$assignedTo.lastName",
          },
        },
      },

      {
        $sort: {
          dueDate: 1,
        },
      },
    ]);

    return overdueTasks;
  }

  // async tenantDashboardRecentActivity(req:Request): Promise<IActivity[]>{}

  async tenantDashboardFinancials(req: Request): Promise<IFinancials[]> {
    const tenantFilter = getTenantFilter(req);
    const tenantId = tenantFilter.tenant;
    const now = new Date();
    const sixMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 5, 1);

    const casesResult = await this.caseModel.aggregate([
      {
        $match: {
          tenant: new Types.ObjectId(tenantId),

          isDeleted: false,

          createdAt: {
            $gte: sixMonthsAgo,
          },
        },
      },

      {
        $group: {
          _id: {
            year: { $year: "$createdAt" },
            month: { $month: "$createdAt" },
          },

          fees: {
            $sum: "$totalFees",
          },

          collected: {
            $sum: "$totalPaid",
          },

          casesCount: {
            $sum: 1,
          },
        },
      },

      {
        $sort: {
          "_id.year": 1,
          "_id.month": 1,
        },
      },

      {
        $project: {
          _id: 0,

          month: {
            $concat: [
              {
                $arrayElemAt: [
                  [
                    "",
                    "Jan",
                    "Feb",
                    "Mar",
                    "Apr",
                    "May",
                    "Jun",
                    "Jul",
                    "Aug",
                    "Sep",
                    "Oct",
                    "Nov",
                    "Dec",
                  ],
                  "$_id.month",
                ],
              },
              " ",
              {
                $toString: "$_id.year",
              },
            ],
          },

          fees: 1,
          collected: 1,
          casesCount: 1,
        },
      },
    ]);
    const paymentsResult = await this.paymentModel.aggregate([
      {
        $match: {
          tenant: new Types.ObjectId(tenantId),

          isDeleted: false,
          isActive: true,

          paymentDate: {
            $gte: sixMonthsAgo,
          },
        },
      },

      {
        $group: {
          _id: {
            year: {
              $year: "$paymentDate",
            },

            month: {
              $month: "$paymentDate",
            },
          },

          expenses: {
            $sum: {
              $cond: [
                {
                  $eq: ["$type", PaymentType.EXPENSE],
                },
                "$amount",
                0,
              ],
            },
          },
        },
      },

      {
        $sort: {
          "_id.year": 1,
          "_id.month": 1,
        },
      },

      {
        $project: {
          _id: 0,

          month: {
            $concat: [
              {
                $arrayElemAt: [
                  [
                    "",
                    "Jan",
                    "Feb",
                    "Mar",
                    "Apr",
                    "May",
                    "Jun",
                    "Jul",
                    "Aug",
                    "Sep",
                    "Oct",
                    "Nov",
                    "Dec",
                  ],
                  "$_id.month",
                ],
              },
              " ",
              {
                $toString: "$_id.year",
              },
            ],
          },

          expenses: 1,
        },
      },
    ]);

    const map = new Map<string, IFinancials>();

    [...paymentsResult, ...casesResult].forEach((item) => {
      const existing = map.get(item.month) ?? {
        month: item.month,
        collected: 0,
        fees: 0,
        expenses: 0,
      };

      map.set(item.month, {
        ...existing,
        ...item,
      });
    });

    const result = Array.from(map.values());

    return result;
  }
}
