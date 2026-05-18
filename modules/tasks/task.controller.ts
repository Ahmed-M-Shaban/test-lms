import type { Request, Response } from "express";
import type { TaskService } from "./task.service.js";
import { HTTPSTATUS } from "@/config/http.js";
import type {
  CreateTaskDto,
  UpdateTaskDto,
  TransitionTaskStatusDto,
  ListTasksQueryDto,
  ListCaseTasksQueryDto,
  UploadAttachmentDto,
} from "./task.schemas.js";

export class TaskController {
  constructor(private readonly taskService: TaskService) {}

  // GET /api/v1/tasks
  listTasks = async (req: Request, res: Response): Promise<void> => {
    const data = await this.taskService.listTasks(
      req,
      req.query as unknown as ListTasksQueryDto,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // POST /api/v1/tasks
  createTask = async (req: Request, res: Response): Promise<void> => {
    const data = await this.taskService.createTask(
      req,
      req.body as CreateTaskDto,
    );
    res.status(HTTPSTATUS.CREATED).json({ status: "success", data });
  };

  // GET /api/v1/tasks/:id
  getTaskById = async (req: Request, res: Response): Promise<void> => {
    const data = await this.taskService.getTaskById(
      req,
      req.params["id"] as string,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // PATCH /api/v1/tasks/:id
  updateTask = async (req: Request, res: Response): Promise<void> => {
    const data = await this.taskService.updateTask(
      req,
      req.params["id"] as string,
      req.body as UpdateTaskDto,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // PATCH /api/v1/tasks/:id/status
  transitionStatus = async (req: Request, res: Response): Promise<void> => {
    const data = await this.taskService.transitionStatus(
      req,
      req.params["id"] as string,
      req.body as TransitionTaskStatusDto,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // DELETE /api/v1/tasks/:id
  softDeleteTask = async (req: Request, res: Response): Promise<void> => {
    await this.taskService.softDeleteTask(req, req.params["id"] as string);
    res.status(HTTPSTATUS.NO_CONTENT).send();
  };

  // POST /api/v1/tasks/:id/attachments
  addAttachment = async (req: Request, res: Response): Promise<void> => {
    // req.file is populated by uploadSingle('attachmentFile') middleware.
    // The route chain guarantees multer runs before this controller method (§4.20).
    if (!req.file) {
      res.status(HTTPSTATUS.BAD_REQUEST).json({
        status: "fail",
        message:
          "لم يتم تقديم ملف مرفق. يرجى إرسال ملف باستخدام حقل 'attachmentFile'.",
      });
      return;
    }

    const data = await this.taskService.addAttachment(
      req,
      req.params["id"] as string,
      req.body as UploadAttachmentDto,
      req.file,
    );
    res.status(HTTPSTATUS.CREATED).json({ status: "success", data });
  };

  // DELETE /api/v1/tasks/:id/attachments/:attachmentId
  deleteAttachment = async (req: Request, res: Response): Promise<void> => {
    const data = await this.taskService.deleteAttachment(
      req,
      req.params["id"] as string,
      req.params["attachmentId"] as string,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // GET /api/v1/cases/:caseId/tasks  (called from CaseRoutes nested endpoint)
  listTasksByCase = async (req: Request, res: Response): Promise<void> => {
    const data = await this.taskService.listTasksByCase(
      req,
      req.params["caseId"] as string,
      req.query as unknown as ListCaseTasksQueryDto,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // GET /api/v1/cases/tasks  (called from CaseRoutes nested endpoint)
  listTasksByCases = async (req: Request, res: Response): Promise<void> => {
    const data = await this.taskService.listTasksByCases(
      req,
      req.body["caseIds"] as string[],
      req.query as unknown as ListCaseTasksQueryDto,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };
}
