/**
 * payment.controller.ts
 *
 * Thin wrappers only — zero business logic, zero try/catch.
 * Express 5 forwards all rejected promises to errorHandler automatically.
 *
 * All methods are arrow functions (auto-bind `this` for router compatibility).
 * req.file is from multer memoryStorage — passed through to the service.
 */

import type { Request, Response } from "express";
import type { PaymentService } from "./payment.service.js";
import { HTTPSTATUS } from "@/config/http.js";
import type {
  CreatePaymentDto,
  UpdatePaymentDto,
  ListPaymentsQueryDto,
  ReportQueryDto,
} from "./payment.schemas.js";

export class PaymentController {
  constructor(private readonly paymentService: PaymentService) {}

  // GET /api/v1/payments/reports/summary
  getReportSummary = async (req: Request, res: Response): Promise<void> => {
    const data = await this.paymentService.getReportSummary(
      req,
      req.query as unknown as ReportQueryDto,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // GET /api/v1/payments
  listPayments = async (req: Request, res: Response): Promise<void> => {
    const data = await this.paymentService.listPayments(
      req,
      req.query as unknown as ListPaymentsQueryDto,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // POST /api/v1/payments
  createPayment = async (req: Request, res: Response): Promise<void> => {
    const data = await this.paymentService.createPayment(
      req,
      req.body as CreatePaymentDto,
      req.file, // undefined when no receipt was uploaded — service handles gracefully
    );
    res.status(HTTPSTATUS.CREATED).json({ status: "success", data });
  };

  // GET /api/v1/payments/:id
  getPaymentById = async (req: Request, res: Response): Promise<void> => {
    const data = await this.paymentService.getPaymentById(
      req,
      req.params["id"] as string,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // PATCH /api/v1/payments/:id
  updatePayment = async (req: Request, res: Response): Promise<void> => {
    const data = await this.paymentService.updatePayment(
      req,
      req.params["id"] as string,
      req.body as UpdatePaymentDto,
      req.file, // undefined when no new receipt — service skips replacement
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // DELETE /api/v1/payments/:id
  softDeletePayment = async (req: Request, res: Response): Promise<void> => {
    await this.paymentService.softDeletePayment(
      req,
      req.params["id"] as string,
    );
    res.status(HTTPSTATUS.NO_CONTENT).send();
  };

  // DELETE /api/v1/payments/:id/receipt
  removeReceipt = async (req: Request, res: Response): Promise<void> => {
    const data = await this.paymentService.removeReceipt(
      req,
      req.params["id"] as string,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // GET /api/v1/cases/:caseId/payments  (nested — called from CaseRoutes)
  listPaymentsByCase = async (req: Request, res: Response): Promise<void> => {
    const data = await this.paymentService.listPaymentsByCase(
      req,
      req.params["caseId"] as string,
      req.query as unknown as ListPaymentsQueryDto,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // GET /api/v1/cases/:caseId/financials  (nested — called from CaseRoutes)
  getCaseFinancials = async (req: Request, res: Response): Promise<void> => {
    const data = await this.paymentService.getCaseFinancials(
      req,
      req.params["caseId"] as string,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };
}
