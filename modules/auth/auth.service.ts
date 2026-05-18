import bcrypt from "bcrypt";
import crypto from "crypto";
import { generateSecret, verify, generateURI } from "otplib";
import qrcode from "qrcode";
import mongoose from "mongoose";
import type { Model } from "mongoose";
import type { Response, CookieOptions } from "express";

import type { IUser } from "@/models/User.model.js";
import type { ITenant } from "@/models/Tenant.model.js";
import type { ISuperAdmin } from "@/models/SuperAdmin.model.js";
import { AppError } from "@/utils/AppError.js";
import {
  hashToken,
  generateRawToken,
  encryptSecret,
  decryptSecret,
} from "@/utils/crypto.js";
import {
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from "@/utils/token.js";
import {
  sendVerificationEmail,
  sendPasswordResetEmail,
} from "@/mailers/mailer.js";
import { env } from "@/config/env.js";
import { HTTPSTATUS } from "@/config/http.js";
import { ErrorCode } from "@/enums/error-code.js";
import type { FirmSignupInput, LoginInput } from "./auth.schemas.js";
import { SubscriptionPlan } from "@/models/subscriptionPlan.model.js";
import { slugify } from "@/modules/tenant/tenant.schemas.js";
import { SubscriptionStatus, TokenAudience, UserRole } from "@/enums/index.js";

// ─── Internal types ───────────────────────────────────────────────────────────

interface IssueTokensParams {
  entityId: string;
  tenantId: string | null;
  role: string;
  audience: TokenAudience;
  res: Response;
  userAgent: string;
  ip: string;
}

interface AuthUserPayload {
  _id: string;
  email: string;
  name: string;
  role: string;
  tenantId: string | null;
}

// Discriminated union — login either hits the 2FA gate or completes fully
type LoginResult =
  | { requiresTwoFactor: true; userId: string }
  | { user: AuthUserPayload };

// ─── Service class ────────────────────────────────────────────────────────────

export class AuthService {
  // ── Cookie options ──────────────────────────────────────────────────────────

  private readonly ACCESS_COOKIE_OPTIONS: CookieOptions = {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "strict",
    maxAge: 15 * 60 * 1000, // 15 minutes
  };

  private readonly REFRESH_COOKIE_OPTIONS: CookieOptions = {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "strict",
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
  };

  // ── Constructor injection ───────────────────────────────────────────────────

  constructor(
    private readonly UserModel: Model<IUser>,
    private readonly TenantModel: Model<ITenant>,
    private readonly SuperAdminModel: Model<ISuperAdmin>,
  ) {}

  // ── Private: token issuance ─────────────────────────────────────────────────

  /**
   * Signs both tokens with the correct audience, stores the hashed refresh
   * token in the database, and sets both as HttpOnly cookies on the response.
   * Tokens are NEVER returned in the response body.
   */
  private async issueTokensAndSetCookies(
    params: IssueTokensParams,
  ): Promise<void> {
    const { entityId, tenantId, role, audience, res, userAgent, ip } = params;

    const accessToken = signAccessToken(
      { sub: entityId, tenantId, role },
      audience,
    );
    const rawRefresh = signRefreshToken({ sub: entityId }, audience);
    const hashedRefresh = hashToken(rawRefresh);

    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const tokenEntry = { token: hashedRefresh, userAgent, ip, expiresAt };

    if (audience === TokenAudience.SUPER_ADMIN) {
      await this.SuperAdminModel.findByIdAndUpdate(entityId, {
        $push: { refreshTokens: tokenEntry },
        lastLoginAt: new Date(),
      });
    } else {
      await this.UserModel.findByIdAndUpdate(entityId, {
        $push: { refreshTokens: tokenEntry },
        lastLoginAt: new Date(),
      });
    }

    res.cookie("access_token", accessToken, this.ACCESS_COOKIE_OPTIONS);
    res.cookie("refresh_token", rawRefresh, this.REFRESH_COOKIE_OPTIONS);
    // Signal cookie — non-HttpOnly so Edge middleware can read it.
    // Carries no secret. The actual security is the HttpOnly access_token.
    res.cookie("is_authenticated", "1", {
      httpOnly: false,
      secure: env.NODE_ENV === "production",
      sameSite: "strict",
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days — matches refresh TTL
    });

    if (audience === TokenAudience.SUPER_ADMIN) {
      res.cookie("is_super_admin", "1", {
        httpOnly: false,
        secure: env.NODE_ENV === "production",
        sameSite: "strict",
        maxAge: 7 * 24 * 60 * 60 * 1000,
      });
    }
  }

  // ── FLOW 1: Self-service firm signup ────────────────────────────────────────

  async firmSignup(
    data: FirmSignupInput,
  ): Promise<{ message: string; tenantId: string; userId: string }> {
    const planId =
      data.subscriptionPlanId ??
      (
        await SubscriptionPlan.findOne({ isDefault: true }).lean()
      )?._id?.toString();

    if (!planId)
      throw new AppError(
        "No default subscription plan configured.",
        HTTPSTATUS.INTERNAL_SERVER_ERROR,
      );

    const plan = await SubscriptionPlan.findById(planId);
    if (!plan || !plan.isActive) {
      throw new AppError(
        "Invalid or inactive subscription plan.",
        HTTPSTATUS.BAD_REQUEST,
        ErrorCode.RESOURCE_NOT_FOUND,
      );
    }

    // Firm admin email must be globally unique (it IS the tenant identifier)
    const existingTenant = await this.TenantModel.findOne({
      adminEmail: data.adminEmail,
    });
    if (existingTenant) {
      throw new AppError(
        "An account with this email already exists.",
        HTTPSTATUS.CONFLICT,
        ErrorCode.AUTH_EMAIL_ALREADY_EXISTS,
      );
    }

    // Generate a unique URL-safe slug from the firm name
    const baseSlug = slugify(data.firmName);
    const slug = baseSlug ? `${baseSlug}-${Date.now()}` : `firm-${Date.now()}`;

    const hashedPassword = await bcrypt.hash(data.adminPassword, 12);

    // Raw token goes in the email link; only the hash is stored in DB
    const rawToken = generateRawToken();
    const hashedToken = hashToken(rawToken);
    const tokenExpires = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24h

    // Create Tenant + FirmAdmin atomically — partial state is impossible
    const session = await mongoose.startSession();
    session.startTransaction();

    try {
      const tempAdminId = new mongoose.Types.ObjectId();

      const [tenant] = await this.TenantModel.create(
        [
          {
            firmName: data.firmName,
            firmNameAr: data.firmNameAr,
            slug,
            adminEmail: data.adminEmail,
            adminName: `${data.adminFirstName} ${data.adminLastName}`,
            adminUserId: tempAdminId, // back-patched
            phone: data.phone ?? "",
            subscriptionPlan: planId,
            subscriptionStatus: SubscriptionStatus.TRIAL,
            trialEndsAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000), // 14-day trial
          },
        ],
        { session },
      );

      const [user] = await this.UserModel.create(
        [
          {
            tenant: tenant!._id,
            firstName: data.adminFirstName,
            lastName: data.adminLastName,
            email: data.adminEmail,
            phone: data.phone ?? "",
            password: hashedPassword,
            role: UserRole.FIRM_ADMIN,
            isEmailVerified: false,
            emailVerificationToken: hashedToken,
            emailVerificationExpires: tokenExpires,
          },
        ],
        { session },
      );

      await session.commitTransaction();

      // Email is sent AFTER commit — a failed email must never roll back the DB record
      await sendVerificationEmail(data.adminEmail, rawToken);

      return {
        message:
          "Registration successful. Please check your email to verify your account.",
        tenantId: tenant!._id.toString(),
        userId: user!._id.toString(),
      };
    } catch (error) {
      await session.abortTransaction();
      throw error;
    } finally {
      session.endSession();
    }
  }

  // ── Email verification ──────────────────────────────────────────────────────

  async verifyEmail(rawToken: string): Promise<{ message: string }> {
    const hashedToken = hashToken(rawToken);

    const user = await this.UserModel.findOne({
      emailVerificationToken: hashedToken,
      emailVerificationExpires: { $gt: new Date() },
    });

    if (!user) {
      throw new AppError(
        "Verification link is invalid or has expired. Please request a new one.",
        HTTPSTATUS.BAD_REQUEST,
        ErrorCode.AUTH_INVALID_OR_EXPIRED_CODE,
      );
    }

    user.isEmailVerified = true;
    user.emailVerificationToken = null;
    user.emailVerificationExpires = null;
    await user.save();

    return { message: "Email verified successfully. You can now log in." };
  }

  // ── Login ───────────────────────────────────────────────────────────────────

  async login(
    data: LoginInput,
    userAgent: string,
    ip: string,
    res: Response,
  ): Promise<LoginResult> {
    // Check SuperAdmin collection first — completely separate from User
    const superAdmin = await this.SuperAdminModel.findOne({
      email: data.email,
    }).select("+password +refreshTokens");

    if (superAdmin) {
      const isMatch = await bcrypt.compare(data.password, superAdmin.password);
      if (!isMatch) {
        throw new AppError(
          "Invalid credentials.",
          HTTPSTATUS.UNAUTHORIZED,
          ErrorCode.AUTH_USER_NOT_FOUND,
        );
      }

      if (superAdmin.twoFactorEnabled) {
        return { requiresTwoFactor: true, userId: superAdmin._id.toString() };
      }

      await this.issueTokensAndSetCookies({
        entityId: superAdmin._id.toString(),
        tenantId: null,
        role: "super_admin",
        audience: TokenAudience.SUPER_ADMIN,
        res,
        userAgent,
        ip,
      });

      return {
        user: {
          _id: superAdmin._id.toString(),
          email: superAdmin.email,
          name: superAdmin.name,
          role: "super_admin",
          tenantId: null,
        },
      };
    }

    // Regular tenant user
    const user = await this.UserModel.findOne({ email: data.email }).select(
      "+password +refreshTokens",
    );

    if (!user || !user.isActive) {
      throw new AppError(
        "Invalid credentials.",
        HTTPSTATUS.UNAUTHORIZED,
        ErrorCode.AUTH_USER_NOT_FOUND,
      );
    }

    if (!user.isEmailVerified) {
      throw new AppError(
        "Please verify your email address before logging in.",
        HTTPSTATUS.UNAUTHORIZED,
        ErrorCode.AUTH_EMAIL_NOT_VERIFIED,
      );
    }

    const isMatch = await bcrypt.compare(data.password, user.password);
    if (!isMatch) {
      throw new AppError(
        "Invalid credentials.",
        HTTPSTATUS.UNAUTHORIZED,
        ErrorCode.AUTH_USER_NOT_FOUND,
      );
    }

    // Verify the tenant is still active
    const tenant = await this.TenantModel.findById(user.tenant).select(
      "isActive subscriptionStatus",
    );
    if (!tenant || !tenant.isActive) {
      throw new AppError(
        "Your firm account has been deactivated. Please contact support.",
        HTTPSTATUS.FORBIDDEN,
        ErrorCode.ACCESS_FORBIDDEN,
      );
    }

    if (user.twoFactorEnabled) {
      return { requiresTwoFactor: true, userId: user._id.toString() };
    }

    await this.issueTokensAndSetCookies({
      entityId: user._id.toString(),
      tenantId: user.tenant.toString(),
      role: user.role,
      audience: TokenAudience.USER,
      res,
      userAgent,
      ip,
    });

    return {
      user: {
        _id: user._id.toString(),
        email: user.email,
        name: `${user.firstName} ${user.lastName}`,
        role: user.role,
        tenantId: user.tenant.toString(),
      },
    };
  }

  // ── Logout ──────────────────────────────────────────────────────────────────

  async logout(
    userId: string,
    role: string,
    rawRefreshToken: string | undefined,
    res: Response,
  ): Promise<{ message: string }> {
    if (rawRefreshToken) {
      const hashedToken = hashToken(rawRefreshToken);
      const Model: Model<any> =
        role === "super_admin" ? this.SuperAdminModel : this.UserModel;

      await Model.findByIdAndUpdate(userId, {
        $pull: { refreshTokens: { token: hashedToken } },
      });
    }

    res.clearCookie("access_token");
    res.clearCookie("refresh_token");
    res.clearCookie("is_authenticated");
    res.clearCookie("is_super_admin");

    return { message: "Logged out successfully." };
  }

  // ── Refresh access token ────────────────────────────────────────────────────

  async refreshAccessToken(
    rawRefreshToken: string,
    userAgent: string,
    ip: string,
    res: Response,
  ): Promise<{ message: string }> {
    // Verify JWT structure and signature — throws if tampered or expired
    const payload = verifyRefreshToken(rawRefreshToken);
    const hashedToken = hashToken(rawRefreshToken);

    // Try regular user first
    const user = await this.UserModel.findById(payload.sub).select(
      "+refreshTokens",
    );

    if (user) {
      const storedToken = user.refreshTokens.find(
        (t) => t.token === hashedToken && t.expiresAt > new Date(),
      );

      if (!storedToken) {
        // Token reuse detected — revoke ALL sessions immediately (security response)
        user.refreshTokens = [];
        await user.save();
        res.clearCookie("access_token");
        res.clearCookie("refresh_token");
        res.clearCookie("is_authenticated");
        res.clearCookie("is_super_admin");
        throw new AppError(
          "Session expired or reused. Please log in again.",
          HTTPSTATUS.UNAUTHORIZED,
          ErrorCode.AUTH_INVALID_TOKEN,
        );
      }

      // Rotate: remove the used token, issue a new pair
      user.refreshTokens = user.refreshTokens.filter(
        (t) => t.token !== hashedToken,
      );
      await user.save();

      await this.issueTokensAndSetCookies({
        entityId: user._id.toString(),
        tenantId: user.tenant.toString(),
        role: user.role,
        audience: TokenAudience.USER,
        res,
        userAgent,
        ip,
      });

      return { message: "Token refreshed successfully." };
    }

    // Try SuperAdmin
    const admin = await this.SuperAdminModel.findById(payload.sub).select(
      "+refreshTokens",
    );

    if (admin) {
      const storedToken = admin.refreshTokens.find(
        (t) => t.token === hashedToken && t.expiresAt > new Date(),
      );

      if (!storedToken) {
        admin.refreshTokens = [];
        await admin.save();
        res.clearCookie("access_token");
        res.clearCookie("refresh_token");
        res.clearCookie("is_authenticated");
        res.clearCookie("is_super_admin");
        throw new AppError(
          "Session expired or reused. Please log in again.",
          HTTPSTATUS.UNAUTHORIZED,
          ErrorCode.AUTH_INVALID_TOKEN,
        );
      }

      admin.refreshTokens = admin.refreshTokens.filter(
        (t) => t.token !== hashedToken,
      );
      await admin.save();

      await this.issueTokensAndSetCookies({
        entityId: admin._id.toString(),
        tenantId: null,
        role: "super_admin",
        audience: TokenAudience.SUPER_ADMIN,
        res,
        userAgent,
        ip,
      });

      return { message: "Token refreshed successfully." };
    }

    res.clearCookie("access_token");
    res.clearCookie("refresh_token");
    res.clearCookie("is_authenticated");
    res.clearCookie("is_super_admin");
    throw new AppError(
      "Session not found. Please log in again.",
      HTTPSTATUS.UNAUTHORIZED,
      ErrorCode.AUTH_TOKEN_NOT_FOUND,
    );
  }

  // ── Forgot password ─────────────────────────────────────────────────────────

  async forgotPassword(email: string): Promise<{ message: string }> {
    // Always return the same message — prevents email enumeration attacks
    const successMessage =
      "If that email is registered, a password reset link has been sent.";

    const user = await this.UserModel.findOne({ email });
    if (!user) return { message: successMessage };

    const rawToken = generateRawToken();
    const hashedToken = hashToken(rawToken);

    user.passwordResetToken = hashedToken;
    user.passwordResetExpires = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes
    await user.save({ validateBeforeSave: false });

    await sendPasswordResetEmail(email, rawToken);

    return { message: successMessage };
  }

  // ── Reset password ──────────────────────────────────────────────────────────

  async resetPassword(
    rawToken: string,
    newPassword: string,
  ): Promise<{ message: string }> {
    const hashedToken = hashToken(rawToken);

    const user = await this.UserModel.findOne({
      passwordResetToken: hashedToken,
      passwordResetExpires: { $gt: new Date() },
    }).select("+refreshTokens");

    if (!user) {
      throw new AppError(
        "Reset link is invalid or has expired.",
        HTTPSTATUS.BAD_REQUEST,
        ErrorCode.AUTH_INVALID_OR_EXPIRED_CODE,
      );
    }

    user.password = await bcrypt.hash(newPassword, 12);
    user.passwordResetToken = null;
    user.passwordResetExpires = null;
    user.refreshTokens = []; // revoke all active sessions on password change
    await user.save();

    return {
      message:
        "Password reset successful. Please log in with your new password.",
    };
  }

  // ── 2FA setup ───────────────────────────────────────────────────────────────

  async setupTwoFactor(
    userId: string,
  ): Promise<{ qrCode: string; secret: string }> {
    const user = await this.UserModel.findById(userId);
    if (!user) {
      throw new AppError(
        "User not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.AUTH_USER_NOT_FOUND,
      );
    }
    if (user.twoFactorEnabled) {
      throw new AppError(
        "2FA is already enabled on this account.",
        HTTPSTATUS.BAD_REQUEST,
      );
    }

    const secret = generateSecret();
    const encryptedSecret = encryptSecret(secret);
    const otpauthUrl = generateURI({
      issuer: "LMS Egypt",
      label: user.email,
      secret,
    });
    const qrCodeDataUrl = await qrcode.toDataURL(otpauthUrl);

    // Store the encrypted secret but do NOT enable 2FA yet —
    // the user must confirm a valid TOTP code first (see confirmTwoFactor)
    await this.UserModel.findByIdAndUpdate(userId, {
      twoFactorSecret: encryptedSecret,
    });

    return {
      qrCode: qrCodeDataUrl,
      secret, // also returned for manual entry in authenticator apps
    };
  }

  // ── 2FA confirm (activates after first successful scan) ─────────────────────

  async confirmTwoFactor(
    userId: string,
    code: string,
  ): Promise<{ message: string; backupCodes: string[] }> {
    const user = await this.UserModel.findById(userId).select(
      "+twoFactorSecret +twoFactorBackupCodes",
    );

    if (!user?.twoFactorSecret) {
      throw new AppError(
        "Please initiate 2FA setup first.",
        HTTPSTATUS.BAD_REQUEST,
        ErrorCode.VERIFICATION_ERROR,
      );
    }

    const secret = decryptSecret(user.twoFactorSecret);
    const isValid = verify({ token: code, secret });

    if (!isValid) {
      throw new AppError(
        "Invalid TOTP code. Please try again.",
        HTTPSTATUS.BAD_REQUEST,
        ErrorCode.AUTH_INVALID_OR_EXPIRED_CODE,
      );
    }

    // Generate 8 one-time backup codes — shown to the user exactly once
    const rawBackupCodes = Array.from(
      { length: 8 },
      () => crypto.randomBytes(4).toString("hex").toUpperCase(), // e.g. "A1B2C3D4"
    );
    const hashedBackupCodes = rawBackupCodes.map(hashToken);

    user.twoFactorEnabled = true;
    user.twoFactorBackupCodes = hashedBackupCodes;
    await user.save();

    return {
      message: "2FA enabled successfully.",
      backupCodes: rawBackupCodes, // frontend must display these prominently — not stored again
    };
  }

  // ── 2FA verify on login ─────────────────────────────────────────────────────

  async verifyTwoFactorLogin(
    userId: string,
    code: string,
    userAgent: string,
    ip: string,
    res: Response,
  ): Promise<{ user: AuthUserPayload }> {
    const user = await this.UserModel.findById(userId).select(
      "+twoFactorSecret +twoFactorBackupCodes +refreshTokens",
    );

    if (!user?.twoFactorSecret) {
      throw new AppError(
        "User not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.AUTH_USER_NOT_FOUND,
      );
    }

    const secret = decryptSecret(user.twoFactorSecret);
    const isTotpValid = verify({ token: code, secret });

    if (!isTotpValid) {
      // TOTP failed — try backup codes
      const hashedCode = hashToken(code);
      const backupIndex = user.twoFactorBackupCodes.indexOf(hashedCode);

      if (backupIndex === -1) {
        throw new AppError(
          "Invalid 2FA code.",
          HTTPSTATUS.UNAUTHORIZED,
          ErrorCode.AUTH_INVALID_OR_EXPIRED_CODE,
        );
      }

      // Consume the backup code — each code is one-time use
      user.twoFactorBackupCodes.splice(backupIndex, 1);
      await user.save();
    }

    await this.issueTokensAndSetCookies({
      entityId: user._id.toString(),
      tenantId: user.tenant.toString(),
      role: user.role,
      audience: TokenAudience.USER,
      res,
      userAgent,
      ip,
    });

    return {
      user: {
        _id: user._id.toString(),
        email: user.email,
        name: `${user.firstName} ${user.lastName}`,
        role: user.role,
        tenantId: user.tenant.toString(),
      },
    };
  }

  // ── 2FA disable ─────────────────────────────────────────────────────────────

  async disableTwoFactor(
    userId: string,
    password: string,
  ): Promise<{ message: string }> {
    const user = await this.UserModel.findById(userId).select("+password");
    if (!user) {
      throw new AppError(
        "User not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.AUTH_USER_NOT_FOUND,
      );
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      throw new AppError(
        "Incorrect password.",
        HTTPSTATUS.UNAUTHORIZED,
        ErrorCode.AUTH_UNAUTHORIZED_ACCESS,
      );
    }

    user.twoFactorEnabled = false;
    user.twoFactorSecret = null;
    user.twoFactorBackupCodes = [];
    await user.save();

    return { message: "2FA has been disabled." };
  }

  // ── Flow 3: Invite accept (Sprint 2) ────────────────────────────────────────

  async acceptInvite(
    rawToken: string,
    password: string,
    userAgent: string,
    ip: string,
    res: Response,
  ): Promise<{ message: string; user: AuthUserPayload }> {
    const hashedToken = hashToken(rawToken);

    const user = await this.UserModel.findOne({
      inviteToken: hashedToken,
      inviteTokenExpires: { $gt: new Date() },
      isInviteAccepted: false,
    }).select("+inviteToken +inviteTokenExpires");

    if (!user) {
      throw new AppError(
        "Invite link is invalid or has expired. Please ask your admin to resend the invitation.",
        HTTPSTATUS.BAD_REQUEST,
        ErrorCode.AUTH_INVALID_OR_EXPIRED_CODE,
      );
    }

    user.password = await bcrypt.hash(password, 12);
    user.isActive = true;
    user.isEmailVerified = true;
    user.isInviteAccepted = true;
    user.inviteToken = null;
    user.inviteTokenExpires = null;
    await user.save();

    await this.issueTokensAndSetCookies({
      entityId: user._id.toString(),
      tenantId: user.tenant.toString(),
      role: user.role,
      audience: TokenAudience.USER,
      res,
      userAgent,
      ip,
    });

    return {
      message: "Account activated successfully.",
      user: {
        _id: user._id.toString(),
        email: user.email,
        name: `${user.firstName} ${user.lastName}`,
        role: user.role,
        tenantId: user.tenant.toString(),
      },
    };
  }

  async validateResetToken(
    rawToken: string,
  ): Promise<{ valid: boolean; message?: string }> {
    const hashedToken = hashToken(rawToken);
    const user = await this.UserModel.findOne({
      passwordResetToken: hashedToken,
      passwordResetExpires: { $gt: new Date() },
    });
    if (!user) {
      return { valid: false, message: "Reset link is invalid or has expired." };
    }
    return { valid: true };
  }

  async getInviteDetails(rawToken: string): Promise<{
    email: string;
    firstName: string;
    lastName: string;
    role: string;
    firmNameAr: string;
    firmName: string;
    expiresAt: string;
  }> {
    const hashedToken = hashToken(rawToken);
    const user = await this.UserModel.findOne({
      inviteToken: hashedToken,
      inviteTokenExpires: { $gt: new Date() },
      isInviteAccepted: false,
    });

    if (!user) {
      throw new AppError(
        "Invite link is invalid or has expired.",
        HTTPSTATUS.BAD_REQUEST,
        ErrorCode.INVITE_TOKEN_INVALID,
      );
    }

    const tenant = await this.TenantModel.findById(user.tenant)
      .select("firmName firmNameAr")
      .lean();

    return {
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      role: user.role,
      firmNameAr: tenant?.firmNameAr ?? "",
      firmName: tenant?.firmName ?? "",
      expiresAt: user.inviteTokenExpires?.toISOString() ?? "",
    };
  }
}
