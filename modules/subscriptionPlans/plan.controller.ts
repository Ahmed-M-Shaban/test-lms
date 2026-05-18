/**
 * modules/subscriptionPlans/plan.controller.ts
 *
 * Thin controller — zero business logic, zero try/catch.
 * Express 5 forwards all rejected promises to errorHandler automatically.
 *
 * Receives PlanService via constructor injection (wired in plan.module.ts).
 */

import type { Request, Response } from "express";
import type { PlanService } from "./plan.service.js";
import { HTTPSTATUS } from "@/config/http.js";

export class PlanController {
  constructor(private readonly planService: PlanService) {}

  // GET /api/v1/super-admin/plans
  listPlans = async (_req: Request, res: Response): Promise<void> => {
    const plans = await this.planService.listPlans();
    res.status(HTTPSTATUS.OK).json({ status: "success", data: { plans } });
  };

  // GET /api/v1/super-admin/plans/:id
  getPlan = async (req: Request, res: Response): Promise<void> => {
    const plan = await this.planService.getPlanById(req.params.id as string);
    res.status(HTTPSTATUS.OK).json({ status: "success", data: { plan } });
  };

  // POST /api/v1/super-admin/plans
  createPlan = async (req: Request, res: Response): Promise<void> => {
    const plan = await this.planService.createPlan(req.body);
    res.status(HTTPSTATUS.CREATED).json({ status: "success", data: { plan } });
  };

  // PATCH /api/v1/super-admin/plans/:id
  updatePlan = async (req: Request, res: Response): Promise<void> => {
    const plan = await this.planService.updatePlan(
      req.params.id as string,
      req.body,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data: { plan } });
  };

  // DELETE /api/v1/super-admin/plans/:id
  deletePlan = async (req: Request, res: Response): Promise<void> => {
    await this.planService.deletePlan(req.params.id as string);
    res.status(HTTPSTATUS.NO_CONTENT).json({ status: "success", data: null });
  };
}
