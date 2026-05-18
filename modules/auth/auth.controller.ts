import type { Request, Response } from "express";
import type { AuthService } from "./auth.service.js";
import { HTTPSTATUS } from "@/config/http.js";

/**
 * Auth controller — thin wrappers only.
 *
 * Rules enforced here:
 *  - Zero business logic
 *  - Zero try/catch — Express 5 forwards all rejected promises to errorHandler
 *  - All methods are arrow functions (auto-bind `this` for router compatibility)
 *  - Tokens are never read from or written to the response body
 */
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  // ── Helper ──────────────────────────────────────────────────────────────────

  private getMeta(req: Request) {
    return {
      userAgent: req.headers["user-agent"] ?? "unknown",
      ip: req.ip ?? "unknown",
    };
  }

  // ── Public routes ───────────────────────────────────────────────────────────

  firmSignup = async (req: Request, res: Response): Promise<void> => {
    const result = await this.authService.firmSignup(req.body);
    res.status(HTTPSTATUS.CREATED).json({ status: "success", data: result });
  };

  verifyEmail = async (req: Request, res: Response): Promise<void> => {
    const result = await this.authService.verifyEmail(
      (req.params["token"] as string) ?? "",
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data: result });
  };

  login = async (req: Request, res: Response): Promise<void> => {
    const { userAgent, ip } = this.getMeta(req);
    const result = await this.authService.login(req.body, userAgent, ip, res);
    res.status(HTTPSTATUS.OK).json({ status: "success", data: result });
  };

  refreshToken = async (req: Request, res: Response): Promise<void> => {
    const rawToken = req.cookies?.refresh_token as string | undefined;
    if (!rawToken) {
      // Throw directly — Express 5 catches this as a rejected-promise equivalent
      throw Object.assign(new Error("No refresh token provided."), {
        statusCode: 401,
      });
    }
    const { userAgent, ip } = this.getMeta(req);
    const result = await this.authService.refreshAccessToken(
      rawToken,
      userAgent,
      ip,
      res,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data: result });
  };

  forgotPassword = async (req: Request, res: Response): Promise<void> => {
    const result = await this.authService.forgotPassword(req.body.email);
    res.status(HTTPSTATUS.OK).json({ status: "success", data: result });
  };

  resetPassword = async (req: Request, res: Response): Promise<void> => {
    const result = await this.authService.resetPassword(
      (req.params["token"] as string) ?? "",
      req.body.password,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data: result });
  };

  verifyTwoFactorLogin = async (req: Request, res: Response): Promise<void> => {
    const { userId, code } = req.body;
    const { userAgent, ip } = this.getMeta(req);
    const result = await this.authService.verifyTwoFactorLogin(
      userId,
      code,
      userAgent,
      ip,
      res,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data: result });
  };

  acceptInvite = async (req: Request, res: Response): Promise<void> => {
    const { token, password } = req.body;
    const { userAgent, ip } = this.getMeta(req);
    const result = await this.authService.acceptInvite(
      token,
      password,
      userAgent,
      ip,
      res,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data: result });
  };

  // ── Protected routes (require valid access_token cookie) ───────────────────

  logout = async (req: Request, res: Response): Promise<void> => {
    const rawToken = req.cookies?.refresh_token as string | undefined;
    const result = await this.authService.logout(
      req.user!._id,
      req.user!.role,
      rawToken,
      res,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data: result });
  };

  getMe = async (req: Request, res: Response): Promise<void> => {
    res
      .status(HTTPSTATUS.OK)
      .json({ status: "success", data: { user: req.user } });
  };

  setupTwoFactor = async (req: Request, res: Response): Promise<void> => {
    const result = await this.authService.setupTwoFactor(req.user!._id);
    res.status(HTTPSTATUS.OK).json({ status: "success", data: result });
  };

  confirmTwoFactor = async (req: Request, res: Response): Promise<void> => {
    const result = await this.authService.confirmTwoFactor(
      req.user!._id,
      req.body.code,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data: result });
  };

  disableTwoFactor = async (req: Request, res: Response): Promise<void> => {
    const result = await this.authService.disableTwoFactor(
      req.user!._id,
      req.body.password,
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data: result });
  };

  validateResetToken = async (req: Request, res: Response): Promise<void> => {
    const result = await this.authService.validateResetToken(
      (req.params["token"] as string) ?? "",
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data: result });
  };

  getInviteDetails = async (req: Request, res: Response): Promise<void> => {
    const result = await this.authService.getInviteDetails(
      (req.params["token"] as string) ?? "",
    );
    res.status(HTTPSTATUS.OK).json({ status: "success", data: result });
  };
}
