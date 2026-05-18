/**
 * modules/tenants/tenant.controller.ts
 *
 * Thin controller — zero business logic, zero try/catch.
 * Express 5 forwards all rejected promises to errorHandler automatically.
 *
 * Receives TenantService via constructor injection (wired in tenant.module.ts).
 */

import type { Request, Response } from "express";
import type { TenantService } from "./tenant.service.js";
import type { ListTenantsQuery } from "./tenant.schemas.js";
import { HTTPSTATUS } from "@/config/http.js";

export class TenantController {
  constructor(private readonly tenantService: TenantService) {}

  // GET /api/v1/super-admin/tenants
  listTenants = async (req: Request, res: Response): Promise<void> => {
    const result = await this.tenantService.listTenants(
      req.query as unknown as ListTenantsQuery,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data: result });
  };

  // GET /api/v1/super-admin/tenants/:id
  getTenant = async (req: Request, res: Response): Promise<void> => {
    const tenant = await this.tenantService.getTenantById(
      req.params.id as string,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data: { tenant } });
  };

  // POST /api/v1/super-admin/tenants
  createTenant = async (req: Request, res: Response): Promise<void> => {
    const result = await this.tenantService.createTenant(req.body);
    res.status(HTTPSTATUS.CREATED).json({
      status: "success",
      message: "Tenant and FirmAdmin created. Welcome email sent.",
      data: {
        tenant: result.tenant,
        adminUserId: result.adminUserId,
      },
    });
  };

  // PATCH /api/v1/super-admin/tenants/:id
  updateTenant = async (req: Request, res: Response): Promise<void> => {
    const tenant = await this.tenantService.updateTenant(
      req.params.id as string,
      req.body,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data: { tenant } });
  };

  // PATCH /api/v1/super-admin/tenants/:id/status
  updateTenantStatus = async (req: Request, res: Response): Promise<void> => {
    const tenant = await this.tenantService.updateTenantStatus(
      req.params.id as string,
      req.body,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data: { tenant } });
  };

  // DELETE /api/v1/super-admin/tenants/:id
  deleteTenant = async (req: Request, res: Response): Promise<void> => {
    await this.tenantService.deleteTenant(req.params.id as string);
    res.status(HTTPSTATUS.NO_CONTENT).json({ status: "success", data: null });
  };
}
