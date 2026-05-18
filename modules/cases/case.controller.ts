// src/modules/cases/case.controller.ts
import type { Request, Response } from "express";
import type { CaseService } from "./case.service.js";
import { HTTPSTATUS } from "../../config/http.js";
import type {
  CreateCaseDto,
  UpdateCaseDto,
  CaseStatusDto,
  CaseQueryDto,
  UploadCaseDocumentDto,
} from "./case.schemas.js";

/**
 * CaseController — thin wrappers only.
 *
 * Rules enforced here (identical to all other controllers in this codebase):
 *   - Zero business logic
 *   - Zero try/catch — Express 5 forwards all rejected promises to errorHandler
 *   - All methods are arrow functions (auto-bind `this` for router compatibility)
 *   - req.file (from multer memoryStorage) is passed through to the service
 */
export class CaseController {
  constructor(private readonly caseService: CaseService) {}

  // GET /api/v1/cases
  getCases = async (req: Request, res: Response): Promise<void> => {
    const data = await this.caseService.getCases(
      req,
      req.query as unknown as CaseQueryDto,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // POST /api/v1/cases
  createCase = async (req: Request, res: Response): Promise<void> => {
    const data = await this.caseService.createCase(
      req,
      req.body as CreateCaseDto,
    );
    res.status(HTTPSTATUS.CREATED).json({ status: "success", data });
  };

  // GET /api/v1/cases/:id
  getCaseById = async (req: Request, res: Response): Promise<void> => {
    const data = await this.caseService.getCaseById(
      req,
      req.params["id"] as string,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // PATCH /api/v1/cases/:id
  updateCase = async (req: Request, res: Response): Promise<void> => {
    const data = await this.caseService.updateCase(
      req,
      req.params["id"] as string,
      req.body as UpdateCaseDto,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // PATCH /api/v1/cases/:id/status
  updateCaseStatus = async (req: Request, res: Response): Promise<void> => {
    const data = await this.caseService.updateCaseStatus(
      req,
      req.params["id"] as string,
      req.body as CaseStatusDto,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // DELETE /api/v1/cases/:id
  deleteCase = async (req: Request, res: Response): Promise<void> => {
    await this.caseService.deleteCase(req, req.params["id"] as string);
    res.status(HTTPSTATUS.NO_CONTENT).send();
  };

  // POST /api/v1/cases/:id/documents
  uploadCaseDocument = async (req: Request, res: Response): Promise<void> => {
    // req.file is populated by uploadSingle('documentFile') middleware.
    // The route chain guarantees multer runs before this controller method.
    // If req.file is undefined here, it means the client sent no file — the
    // validate(uploadCaseDocumentSchema) middleware will have already caught
    // any body validation issues, but file absence is handled in the service.
    const data = await this.caseService.uploadCaseDocument(
      req,
      req.params["id"] as string,
      req.body as UploadCaseDocumentDto,
      req.file!, // multer guarantees this is present on this route
    );
    res.status(HTTPSTATUS.CREATED).json({ status: "success", data });
  };

  // DELETE /api/v1/cases/:id/documents/:documentId
  removeCaseDocument = async (req: Request, res: Response): Promise<void> => {
    const data = await this.caseService.removeCaseDocument(
      req,
      req.params["id"] as string,
      req.params["documentId"] as string,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // GET /api/v1/clients/:clientId/cases  (called from ClientController)
  getCasesByClient = async (req: Request, res: Response): Promise<void> => {
    const data = await this.caseService.getCasesByClient(
      req,
      req.params["clientId"] as string,
      req.query as unknown as CaseQueryDto,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // GET /api/v1/cases/:id/documents/:documentId/signed-url
  getDocumentSignedUrl = async (req: Request, res: Response): Promise<void> => {
    const data = await this.caseService.getDocumentSignedUrl(
      req,
      req.params["id"] as string,
      req.params["documentId"] as string,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };
}
