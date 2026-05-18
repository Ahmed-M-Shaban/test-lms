import crypto from "crypto";
import type { Request } from "express";
import type { IUser } from "@/models/User.model.js";
import { AppError } from "@/utils/AppError.js";
import { HTTPSTATUS } from "@/config/http.js";
import { ErrorCode } from "@/enums/error-code.js";
import { getTenantFilter } from "@/middleware/enforceTenant.js";
import { DEFAULT_PERMISSIONS } from "@/config/role-permission.js";
import { sendInviteEmail } from "@/mailers/mailer.js";
import type {
  ListUsersQuery,
  InviteUserInput,
  UpdateUserInput,
  UpdateMeInput,
} from "./user.schema.js";
import type { Document, Model, Types } from "mongoose";
import { generateRawToken, hashToken } from "@/utils/crypto.js";
import { TaskStatus, UserRole } from "@/enums/index.js";
import { Case } from "@/models/case.model.js";
import { Task } from "@/models/task.model.js";

// ─── Pagination helper type ───────────────────────────────────────────────────

interface PaginationMeta {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

// ─── Service ──────────────────────────────────────────────────────────────────

export class UserService {
  constructor(private readonly UserModel: Model<IUser>) {}

  // ── List users (FirmAdmin only) ─────────────────────────────────────────────

  async listUsers(
    req: Request,
  ): Promise<{ items: IUser[]; pagination: PaginationMeta }> {
    const tenantFilter = getTenantFilter(req);
    const { page, limit, role, isActive, search } =
      req.query as unknown as ListUsersQuery;

    // Base filter — soft-delete is handled by the pre('find') hook but we
    // also add it explicitly so countDocuments (which uses aggregate, not find)
    // respects it correctly.
    const filter: Record<string, unknown> = {
      ...tenantFilter,
      isDeleted: false,
    };

    if (role !== undefined) filter["role"] = role;
    if (isActive !== undefined) filter["isActive"] = isActive;

    if (search) {
      filter["$or"] = [
        { firstName: { $regex: search, $options: "i" } },
        { lastName: { $regex: search, $options: "i" } },
        { email: { $regex: search, $options: "i" } },
      ];
    }

    const [items, total] = await Promise.all([
      this.UserModel.find(filter)
        .select(
          "-password -refreshTokens -inviteToken -twoFactorSecret -twoFactorBackupCodes -__v",
        )
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      this.UserModel.countDocuments(filter),
    ]);

    return {
      items,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  // ── Get user by ID (FirmAdmin only) ─────────────────────────────────────────

  async getUserById(req: Request): Promise<{
    user: Omit<IUser, keyof Document> & {
      _id: Types.ObjectId;
      activeCasesCount: number;
      completedTasksCount: number;
    };
  }> {
    const tenantFilter = getTenantFilter(req);

    // Use findOne (not findById) to enforce tenant scoping.
    // findOne bypasses the pre('find') hook — this is intentional:
    // FirmAdmin must be able to view soft-deleted users for audit purposes (§9 project memory).
    const user = await this.UserModel!.findOne({
      _id: req.params["id"] as string,
      ...tenantFilter,
    })
      .select(
        "-password -refreshTokens -inviteToken -twoFactorSecret -twoFactorBackupCodes -__v",
      )
      .lean();

    if (!user) {
      throw new AppError(
        "User not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.USER_NOT_FOUND,
      );
    }

    const activeCasesCount = await Case.countDocuments({
      ...tenantFilter,
      isDeleted: false,
      responsibleLawyer: user._id,
    });

    const completedTasksCount = await Task.countDocuments({
      ...tenantFilter,
      isDeleted: false,
      assignedTo: user._id,
      status: TaskStatus.COMPLETED,
    });

    return { user: { ...user, activeCasesCount, completedTasksCount } };
  }

  // ── Invite user (FirmAdmin only) ────────────────────────────────────────────

  async inviteUser(req: Request): Promise<{ user: Partial<IUser> }> {
    const tenantFilter = getTenantFilter(req);
    const { email, firstName, lastName, role, permissions, phone } =
      req.body as InviteUserInput;

    // Check for existing user within this tenant.
    // We query WITHOUT the soft-delete hook (findOne bypasses pre('find'))
    // so we can detect and resurrect soft-deleted users with the same email.
    const existing = await this.UserModel.findOne({ ...tenantFilter, email });

    if (existing && !existing.isDeleted) {
      throw new AppError(
        "A user with this email already exists in your firm.",
        HTTPSTATUS.CONFLICT,
        ErrorCode.USER_ALREADY_EXISTS,
      );
    }

    // Raw token goes in the email link; only the SHA-256 hash is stored in DB.
    // This is identical to the password reset + email verification pattern.
    const rawToken = generateRawToken();
    const hashedToken = hashToken(rawToken);
    const expires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

    // Resolve permissions: use provided override, or fall back to role defaults.
    const resolvedPermissions: string[] =
      permissions ??
      DEFAULT_PERMISSIONS[role as UserRole.LAWYER | UserRole.SECRETARY] ??
      [];

    let user;

    if (existing && existing.isDeleted) {
      // ── Resurrect a soft-deleted user ────────────────────────────────────
      // Reuse the existing document instead of creating a new one. This
      // preserves the ObjectId which may be referenced in other collections.
      existing.isDeleted = false;
      existing.deletedAt = null;
      existing.firstName = firstName;
      existing.lastName = lastName;
      existing.role = role;
      existing.permissions = resolvedPermissions;
      existing.phone = phone ?? existing.phone;
      existing.isActive = false; // activated only on invite accept
      existing.isEmailVerified = false;
      existing.isInviteAccepted = false;
      existing.inviteToken = hashedToken;
      existing.inviteTokenExpires = expires;
      existing.refreshTokens = []; // clear any stale sessions
      user = await existing.save();
    } else {
      // ── Create fresh user ─────────────────────────────────────────────────
      // isActive: false — account is activated only when the user accepts the invite
      // password: not set yet — the user sets it during invite accept
      user = await this.UserModel.create({
        tenant: tenantFilter["tenant"],
        email,
        firstName,
        lastName,
        role,
        permissions: resolvedPermissions,
        phone: phone ?? "",
        isActive: false,
        isEmailVerified: false,
        isInviteAccepted: false,
        inviteToken: hashedToken,
        inviteTokenExpires: expires,
        // password is required by schema — set a random placeholder that can
        // never be used for login (acceptInvite will replace it with bcrypt hash)
        password: crypto.randomBytes(32).toString("hex"),
      });
    }

    // Email is sent after DB commit. A failed email must NOT roll back the user record.
    // (Architecture rule §1: email is non-fatal outside transactions)
    try {
      await sendInviteEmail(email, firstName, rawToken, role);
    } catch (emailErr) {
      console.warn(
        "[UserService.inviteUser] Failed to send invite email — user created but email not sent.",
        emailErr,
      );
    }

    return {
      user: {
        _id: user._id,
        email: user.email,
        role: user.role,
      },
    };
  }

  // ── Update user profile + permissions (FirmAdmin only) ─────────────────────

  async updateUser(req: Request): Promise<{ user: IUser }> {
    const tenantFilter = getTenantFilter(req);
    const { firstName, lastName, phone, permissions } =
      req.body as UpdateUserInput;

    // findOne is used (not find) to bypass the soft-delete hook intentionally —
    // but we then guard against soft-deleted records in the check below.
    const user = await this.UserModel.findOne({
      _id: req.params["id"] as string,
      ...tenantFilter,
    });

    if (!user || user.isDeleted) {
      throw new AppError(
        "User not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.USER_NOT_FOUND,
      );
    }

    // firm_admin records are protected from modification via this endpoint.
    // The only path to modifying a firm_admin is Super Admin → tenant management.
    if (user.role === UserRole.FIRM_ADMIN) {
      throw new AppError(
        "Firm admin profile cannot be modified via this endpoint.",
        HTTPSTATUS.FORBIDDEN,
        ErrorCode.CANNOT_MODIFY_FIRM_ADMIN,
      );
    }

    if (firstName !== undefined) user.firstName = firstName;
    if (lastName !== undefined) user.lastName = lastName;
    if (phone !== undefined) user.phone = phone;
    if (permissions !== undefined) user.permissions = permissions as string[];

    await user.save();

    // Re-fetch to return clean document (without sensitive fields)
    const updated = await this.UserModel.findById(user._id).select(
      "-password -refreshTokens -inviteToken -twoFactorSecret -twoFactorBackupCodes -__v",
    );

    return { user: updated! };
  }

  // ── Activate / deactivate user (FirmAdmin only) ────────────────────────────

  async updateUserStatus(req: Request): Promise<{ user: Partial<IUser> }> {
    const tenantFilter = getTenantFilter(req);
    const { isActive } = req.body as { isActive: boolean };

    // Self-deactivation guard — compare by _id string, not email, to prevent spoofing
    if (req.user!._id.toString() === req.params["id"]) {
      throw new AppError(
        "You cannot deactivate your own account.",
        HTTPSTATUS.BAD_REQUEST,
        ErrorCode.CANNOT_SELF_DEACTIVATE,
      );
    }

    const user = await this.UserModel.findOne({
      _id: req.params["id"] as string,
      ...tenantFilter,
    });

    if (!user || user.isDeleted) {
      throw new AppError(
        "User not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.USER_NOT_FOUND,
      );
    }

    if (user.role === UserRole.FIRM_ADMIN) {
      throw new AppError(
        "Firm admin status cannot be changed via this endpoint.",
        HTTPSTATUS.FORBIDDEN,
        ErrorCode.CANNOT_MODIFY_FIRM_ADMIN,
      );
    }

    user.isActive = isActive;
    await user.save();

    return { user: { _id: user._id, isActive: user.isActive } };
  }

  // ── Soft-delete user (FirmAdmin only) ──────────────────────────────────────

  async deleteUser(req: Request): Promise<null> {
    const tenantFilter = getTenantFilter(req);

    // Self-delete guard
    if (req.user!._id.toString() === req.params["id"]) {
      throw new AppError(
        "You cannot delete your own account.",
        HTTPSTATUS.BAD_REQUEST,
        ErrorCode.CANNOT_SELF_DEACTIVATE,
      );
    }

    const user = await this.UserModel.findOne({
      _id: req.params["id"] as string,
      ...tenantFilter,
    });

    if (!user || user.isDeleted) {
      throw new AppError(
        "User not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.USER_NOT_FOUND,
      );
    }

    if (user.role === UserRole.FIRM_ADMIN) {
      throw new AppError(
        "Firm admin cannot be deleted via this endpoint.",
        HTTPSTATUS.FORBIDDEN,
        ErrorCode.CANNOT_MODIFY_FIRM_ADMIN,
      );
    }

    user.isDeleted = true;
    user.deletedAt = new Date();
    user.isActive = false;
    user.refreshTokens = []; // immediately revoke all active sessions (TD-11 pattern)

    await user.save();

    return null; // controller sends 204 No Content
  }

  // ── Get own profile (any authenticated role) ────────────────────────────────

  async getMe(req: Request): Promise<{ user: Partial<IUser> }> {
    // No tenant filter needed — user is already scoped by their own JWT
    const user = await this.UserModel.findById(req.user!._id).select(
      "-password -refreshTokens -inviteToken -twoFactorSecret -twoFactorBackupCodes -__v",
    );

    if (!user) {
      throw new AppError(
        "User not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.USER_NOT_FOUND,
      );
    }

    return { user };
  }

  // ── Update own profile (any authenticated role) ─────────────────────────────

  async updateMe(req: Request): Promise<{ user: Partial<IUser> }> {
    const { firstName, lastName, phone } = req.body as UpdateMeInput;

    const user = await this.UserModel.findById(req.user!._id);

    if (!user) {
      throw new AppError(
        "User not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.USER_NOT_FOUND,
      );
    }

    // Self-service profile update — role and permissions are NOT updatable here.
    // Only FirmAdmin can change another user's role/permissions via PATCH /users/:id.
    if (firstName !== undefined) user.firstName = firstName;
    if (lastName !== undefined) user.lastName = lastName;
    if (phone !== undefined) user.phone = phone;

    await user.save();

    const updated = await this.UserModel.findById(user._id).select(
      "-password -refreshTokens -inviteToken -twoFactorSecret -twoFactorBackupCodes -__v",
    );

    return { user: updated! };
  }
}
