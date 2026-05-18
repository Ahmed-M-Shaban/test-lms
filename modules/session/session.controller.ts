import type { Request, Response } from "express";
import type { SessionService } from "./session.service.js";
import { HTTPSTATUS } from "@/config/http.js";
import type {
  CreateSessionDto,
  UpdateSessionDto,
  RecordOutcomeDto,
  SessionQueryDto,
  CalendarDailyDto,
  CalendarWeeklyDto,
} from "./session.schemas.js";

/**
 * SessionController — thin wrappers only.
 *
 * Rules enforced here (identical to all other controllers in this codebase):
 *   - Zero business logic
 *   - Zero try/catch — Express 5 forwards all rejected promises to errorHandler
 *   - All methods are arrow functions (auto-bind `this` for router compatibility)
 */
export class SessionController {
  constructor(private readonly sessionService: SessionService) {}

  // GET /api/v1/sessions
  getSessions = async (req: Request, res: Response): Promise<void> => {
    const data = await this.sessionService.getSessions(
      req,
      req.query as unknown as SessionQueryDto,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // POST /api/v1/sessions
  createSession = async (req: Request, res: Response): Promise<void> => {
    const data = await this.sessionService.createSession(
      req,
      req.body as CreateSessionDto,
    );
    res.status(HTTPSTATUS.CREATED).json({ status: "success", data });
  };

  // GET /api/v1/sessions/calendar/daily
  getCalendarDay = async (req: Request, res: Response): Promise<void> => {
    const data = await this.sessionService.getCalendarDay(
      req,
      req.query as unknown as CalendarDailyDto,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // GET /api/v1/sessions/calendar/weekly
  getCalendarWeek = async (req: Request, res: Response): Promise<void> => {
    const data = await this.sessionService.getCalendarWeek(
      req,
      req.query as unknown as CalendarWeeklyDto,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // GET /api/v1/sessions/:id
  getSessionById = async (req: Request, res: Response): Promise<void> => {
    const data = await this.sessionService.getSessionById(
      req,
      req.params["id"] as string,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // PATCH /api/v1/sessions/:id
  updateSession = async (req: Request, res: Response): Promise<void> => {
    const data = await this.sessionService.updateSession(
      req,
      req.params["id"] as string,
      req.body as UpdateSessionDto,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // PATCH /api/v1/sessions/:id/outcome
  recordOutcome = async (req: Request, res: Response): Promise<void> => {
    const data = await this.sessionService.recordOutcome(
      req,
      req.params["id"] as string,
      req.body as RecordOutcomeDto,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // DELETE /api/v1/sessions/:id
  deleteSession = async (req: Request, res: Response): Promise<void> => {
    await this.sessionService.deleteSession(req, req.params["id"] as string);
    res.status(HTTPSTATUS.NO_CONTENT).send();
  };
}
