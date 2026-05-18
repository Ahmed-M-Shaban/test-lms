/**
 * paymob.controller.ts
 *
 * Thin wrapper — zero business logic, zero try/catch.
 * Express 5 forwards all rejected promises to errorHandler automatically.
 */

import type { Request, Response } from "express";
import type { PaymobService } from "./paymob.service.js";
import { HTTPSTATUS } from "@/config/http.js";

export class PaymobController {
  constructor(private readonly paymobService: PaymobService) {}

  // POST /api/v1/payments/:id/paymob/initiate
  initiateCheckout = async (req: Request, res: Response): Promise<void> => {
    const data = await this.paymobService.initiateCheckout(
      req.params["id"] as string,
      req.user!.tenantId!,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };
}
