import { type Request, type Response } from "express";
import type { DashboardService } from "./dashboard.service.js";
import { HTTPSTATUS } from "@/config/http.js";

export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  // GET /api/v1/dashboard/stats
  tenantDashboardStats = async (req: Request, res: Response): Promise<void> => {
    const data = await this.dashboardService.tenantDashboardStats(req);

    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // GET /api/v1/dashboard/sessions
  tenantDashboardUpcomingSessions = async (
    req: Request,
    res: Response,
  ): Promise<void> => {
    const data =
      await this.dashboardService.tenantDashboardUpcomingSessions(req);

    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // GET /api/v1/dashboard/tasks
  tenantDashboardOverdueTasks = async (
    req: Request,
    res: Response,
  ): Promise<void> => {
    const data = await this.dashboardService.tenantDashboardOverdueTasks(req);

    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // GET /api/v1/dashboard/activity
  // tenantDashboardRecentActivity = async (
  //   req: Request,
  //   res: Response,
  // ): Promise<void> => {
  //   const data = await this.dashboardService.tenantDashboardRecentActivity(req);

  //   res.status(HTTPSTATUS.OK).json({ status: "success", data });
  // };

  // GET /api/v1/dashboard/financials
  tenantDashboardFinancials = async (
    req: Request,
    res: Response,
  ): Promise<void> => {
    const data = await this.dashboardService.tenantDashboardFinancials(req);

    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };
}
