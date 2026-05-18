import type { Request, Response } from "express";
import type { UserService } from "./user.service.js";
import { HTTPSTATUS } from "@/config/http.js";

/**
 * UserController — thin wrappers only.
 *
 * Rules enforced here (same as all other controllers in this codebase):
 *   - Zero business logic
 *   - Zero try/catch — Express 5 forwards all rejected promises to errorHandler
 *   - All methods are arrow functions (auto-bind `this` for router compatibility)
 */
export class UserController {
  constructor(private readonly userService: UserService) {}

  // GET /api/v1/users
  listUsers = async (req: Request, res: Response): Promise<void> => {
    const data = await this.userService.listUsers(req);
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // GET /api/v1/users/me
  getMe = async (req: Request, res: Response): Promise<void> => {
    const data = await this.userService.getMe(req);
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // PATCH /api/v1/users/me
  updateMe = async (req: Request, res: Response): Promise<void> => {
    const data = await this.userService.updateMe(req);
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // GET /api/v1/users/:id
  getUserById = async (req: Request, res: Response): Promise<void> => {
    const data = await this.userService.getUserById(req);
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // POST /api/v1/users/invite
  inviteUser = async (req: Request, res: Response): Promise<void> => {
    const data = await this.userService.inviteUser(req);
    res.status(HTTPSTATUS.CREATED).json({ status: "success", data });
  };

  // PATCH /api/v1/users/:id
  updateUser = async (req: Request, res: Response): Promise<void> => {
    const data = await this.userService.updateUser(req);
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // PATCH /api/v1/users/:id/status
  updateUserStatus = async (req: Request, res: Response): Promise<void> => {
    const data = await this.userService.updateUserStatus(req);
    res.status(HTTPSTATUS.OK).json({ status: "success", data });
  };

  // DELETE /api/v1/users/:id
  deleteUser = async (req: Request, res: Response): Promise<void> => {
    await this.userService.deleteUser(req);
    res.status(HTTPSTATUS.NO_CONTENT).send();
  };
}
