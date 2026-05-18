import type { Request, Response } from "express";
import type { PoaService } from "./poa.service.js";
import { HTTPSTATUS } from "@/config/http.js";
import type { CreatePoaInput, UpdatePoaInput } from "./poa.schemas.js";

/**
 * PoaController — thin wrappers only.
 *
 * Rules enforced here:
 *   - Zero business logic
 *   - Zero try/catch — Express 5 forwards all rejected promises to errorHandler
 *   - All methods are arrow functions (auto-bind `this` for router compatibility)
 *   - req.file (from multer memoryStorage) is passed through to the service.
 *     When no file is uploaded, req.file is undefined — the service handles this
 *     gracefully by skipping the Cloudinary upload (documentUrl remains null).
 */
export class PoaController {
  constructor(private readonly poaService: PoaService) {}

  // GET /api/v1/poas
  listPoas = async (req: Request, res: Response): Promise<void> => {
    const { page, limit, clientId, poaType, isActive, poaYear } =
      req.query as any;
    const data = await this.poaService.listPoas(req, {
      page: (page ? Number(page) : undefined) as number,
      limit: (limit ? Number(limit) : undefined) as number,
      clientId,
      poaType,
      isActive: (isActive !== undefined
        ? isActive === "true"
        : undefined) as boolean,
      poaYear: (poaYear ? Number(poaYear) : undefined) as number,
    });
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // POST /api/v1/poas
  createPoa = async (req: Request, res: Response): Promise<void> => {
    const data = await this.poaService.createPoa(
      req,
      req.body as CreatePoaInput,
      req.file, // undefined when no file was uploaded — service handles gracefully
    );
    res.status(HTTPSTATUS.CREATED).json({ status: "success", data });
  };

  // GET /api/v1/poas/:id
  getPoaById = async (req: Request, res: Response): Promise<void> => {
    const data = await this.poaService.getPoaById(
      req,
      req.params["id"] as string,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // PATCH /api/v1/poas/:id
  updatePoa = async (req: Request, res: Response): Promise<void> => {
    const data = await this.poaService.updatePoa(
      req,
      req.params["id"] as string,
      req.body as UpdatePoaInput,
      req.file, // undefined when no file was uploaded — service skips replacement
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // PATCH /api/v1/poas/:id/status
  togglePoaStatus = async (req: Request, res: Response): Promise<void> => {
    const data = await this.poaService.togglePoaStatus(
      req,
      req.params["id"] as string,
      req.body.isActive as boolean,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // DELETE /api/v1/poas/:id
  deletePoa = async (req: Request, res: Response): Promise<void> => {
    await this.poaService.deletePoa(req, req.params["id"] as string);
    res.status(HTTPSTATUS.NO_CONTENT).send();
  };
}
