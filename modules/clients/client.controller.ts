import type { Request, Response } from "express";
import type { ClientService } from "./client.service.js";
import type { PoaService } from "@/modules/powerOfAttorney/poa.service.js";
import { HTTPSTATUS } from "@/config/http.js";
import type { CreateClientInput, UpdateClientInput } from "./client.schemas.js";
import type { CaseService } from "@/modules/cases/case.service.js";
import type { CaseQueryDto } from "@/modules/cases/case.schemas.js";

/**
 * ClientController — thin wrappers only.
 *
 * Rules enforced here:
 *   - Zero business logic
 *   - Zero try/catch — Express 5 forwards all rejected promises to errorHandler
 *   - All methods are arrow functions (auto-bind `this` for router compatibility)
 *
 * PoaService is injected via constructor to serve the nested
 * GET /clients/:clientId/poas route. This avoids a circular module import
 * between the clients and powerOfAttorney modules (both are wired in
 * client.module.ts which is the single composition root).
 */
export class ClientController {
  constructor(
    private readonly clientService: ClientService,
    private readonly poaService: PoaService,
    private readonly caseService: CaseService,
  ) {}

  // GET /api/v1/clients
  listClients = async (req: Request, res: Response): Promise<void> => {
    const {
      page,
      limit,
      search,
      clientType,
      assignedLawyer,
      governorate,
      isActive,
    } = req.query as any;
    const data = await this.clientService.listClients(req, {
      page: (page ? Number(page) : undefined) as number,
      limit: (limit ? Number(limit) : undefined) as number,
      search,
      clientType,
      assignedLawyer,
      governorate,
      isActive: (isActive !== undefined
        ? isActive === "true"
        : undefined) as boolean,
    });
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // POST /api/v1/clients
  createClient = async (req: Request, res: Response): Promise<void> => {
    const data = await this.clientService.createClient(
      req,
      req.body as CreateClientInput,
    );
    res.status(HTTPSTATUS.CREATED).json({ status: "success", data });
  };

  // GET /api/v1/clients/:id
  getClientById = async (req: Request, res: Response): Promise<void> => {
    const data = await this.clientService.getClientById(
      req,
      req.params["id"] as string,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // GET /api/v1/clients/:clientId/poas  (nested route — served by PoaService)
  getPoasByClient = async (req: Request, res: Response): Promise<void> => {
    const data = await this.poaService.getPoasByClient(
      req,
      req.params["clientId"] as string,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // GET /api/v1/clients/:clientId/cases  (nested route — served by CaseService)
  getCasesByClient = async (req: Request, res: Response): Promise<void> => {
    const data = await this.caseService.getCasesByClient(
      req,
      req.params["clientId"] as string,
      req.query as unknown as CaseQueryDto,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // PATCH /api/v1/clients/:id
  updateClient = async (req: Request, res: Response): Promise<void> => {
    const data = await this.clientService.updateClient(
      req,
      req.params["id"] as string,
      req.body as UpdateClientInput,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // PATCH /api/v1/clients/:id/status
  toggleClientStatus = async (req: Request, res: Response): Promise<void> => {
    const data = await this.clientService.toggleClientStatus(
      req,
      req.params["id"] as string,
      req.body.isActive as boolean,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // DELETE /api/v1/clients/:id
  deleteClient = async (req: Request, res: Response): Promise<void> => {
    await this.clientService.deleteClient(req, req.params["id"] as string);
    res.status(HTTPSTATUS.NO_CONTENT).send();
  };
}
