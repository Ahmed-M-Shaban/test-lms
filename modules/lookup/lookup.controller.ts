/**
 * modules/lookup/lookup.controller.ts
 *
 * Thin controller — zero business logic, zero try/catch.
 * Receives LookupService via constructor injection (wired in lookup.module.ts).
 */

import type { Request, Response } from "express";
import type { LookupService } from "./lookup.service.js";
import { HTTPSTATUS } from "@/config/http.js";

export class LookupController {
  constructor(private readonly lookupService: LookupService) {}

  // GET /api/v1/governorates
  getGovernorates = async (_req: Request, res: Response): Promise<void> => {
    const governorates = await this.lookupService.getGovernorates();
    res
      .status(HTTPSTATUS.OK)
      .json({ status: "success", data: { governorates } });
  };

  // GET /api/v1/courts?governorateId=<id>
  getCourts = async (req: Request, res: Response): Promise<void> => {
    const courts = await this.lookupService.getCourts(
      req.query.governorateId as string | undefined,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data: { courts } });
  };

  // GET /api/v1/departments?courtId=<id>
  getDepartments = async (req: Request, res: Response): Promise<void> => {
    const departments = await this.lookupService.getDepartments(
      req.query.courtId as string | undefined,
    );
    res
      .status(HTTPSTATUS.OK)
      .json({ status: "success", data: { departments } });
  };
}
