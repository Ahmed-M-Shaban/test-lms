import { Router } from "express";
import type { AuthController } from "./auth.controller.js";
import { validate } from "@/middleware/validate.js";
import { protect } from "@/middleware/protect.js";
import {
  FirmSignupSchema,
  LoginSchema,
  ForgotPasswordSchema,
  ResetPasswordSchema,
  VerifyEmailSchema,
  TwoFactorVerifySchema,
  TwoFactorConfirmSchema,
  TwoFactorDisableSchema,
  AcceptInviteSchema,
  ValidateResetTokenSchema,
  InviteDetailsSchema,
} from "./auth.schemas.js";

/**
 * Auth router factory — accepts an already-instantiated controller so the
 * router itself holds no construction logic. AuthModule wires this up.
 *
 * Public routes:   no auth required
 * Protected routes: require a valid `access_token` HttpOnly cookie (protect middleware)
 */
export class AuthRouter {
  static create(controller: AuthController): Router {
    const router = Router();

    // ── Public ──────────────────────────────────────────────────────────────

    /** Flow 1: Self-service firm signup — creates Tenant + FirmAdmin atomically */
    router.post("/signup", validate(FirmSignupSchema), controller.firmSignup);

    /** Shared login endpoint for all roles (FirmAdmin, Lawyer, Secretary, SuperAdmin) */
    router.post("/login", validate(LoginSchema), controller.login);

    /** Rotates the refresh token and issues a new access token */
    router.post("/refresh-token", controller.refreshToken);

    /** Marks the user's email as verified and clears the verification token */
    router.get(
      "/verify-email/:token",
      validate(VerifyEmailSchema),
      controller.verifyEmail,
    );

    /** Always returns 200 — prevents email enumeration */
    router.post(
      "/forgot-password",
      validate(ForgotPasswordSchema),
      controller.forgotPassword,
    );

    /** Resets password and revokes all active sessions */
    router.patch(
      "/reset-password/:token",
      validate(ResetPasswordSchema),
      controller.resetPassword,
    );

    /** OD-19: Validate reset token without consuming it */
    router.get(
      "/validate-reset-token/:token",
      validate(ValidateResetTokenSchema),
      controller.validateResetToken,
    );

    /** OD-20: Get invite details for pre-populating form */
    router.get(
      "/invite/details/:token",
      validate(InviteDetailsSchema),
      controller.getInviteDetails,
    );

    /** Second step of login when 2FA is enabled — accepts TOTP or backup code */
    router.post(
      "/2fa/verify",
      validate(TwoFactorVerifySchema),
      controller.verifyTwoFactorLogin,
    );

    /** Flow 3: Employee accepts invite link and sets their password */
    router.post(
      "/invite/accept",
      validate(AcceptInviteSchema),
      controller.acceptInvite,
    );

    // ── Protected (valid access_token cookie required) ───────────────────────

    /** Clears cookies and removes the refresh token from DB */
    router.post("/logout", protect, controller.logout);

    /** Returns the decoded req.user payload — useful for session hydration */
    router.get("/me", protect, controller.getMe);

    /** Step 1: Generates a TOTP secret and returns a QR code */
    router.post("/2fa/setup", protect, controller.setupTwoFactor);

    /** Step 2: Verifies the first TOTP code, activates 2FA, returns 8 backup codes */
    router.post(
      "/2fa/confirm",
      protect,
      validate(TwoFactorConfirmSchema),
      controller.confirmTwoFactor,
    );

    /** Requires password confirmation before clearing all 2FA data */
    router.post(
      "/2fa/disable",
      protect,
      validate(TwoFactorDisableSchema),
      controller.disableTwoFactor,
    );

    return router;
  }
}
