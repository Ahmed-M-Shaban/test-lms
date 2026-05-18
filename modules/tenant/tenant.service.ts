/**
 * modules/tenants/tenant.service.ts
 *
 * All business logic for Tenant management.
 *
 * Key design decisions:
 *   1. `createTenant` runs inside a Mongoose session transaction to guarantee
 *      Tenant + FirmAdmin User are created atomically.
 *      REQUIREMENT: MongoDB must be running as a replica set (or Atlas cluster).
 *      For local dev: `mongod --replSet rs0` or use MongoDB Atlas free tier.
 *
 *   2. Welcome email is sent OUTSIDE the transaction — email failure does not
 *      roll back tenant creation. A failed email is logged as a warning.
 *
 *   3. The temp password is passed as plaintext to User.create() — the
 *      pre-save hook on UserSchema (established in Sprint 0) hashes it.
 *      If there is no pre-save hook, import bcrypt here and hash manually.
 *
 *   4. Slug generation: Arabic-only names produce an empty slug after stripping
 *      non-ASCII chars, so we always append a timestamp to guarantee uniqueness.
 */

import mongoose from "mongoose";
import crypto from "crypto";
import { HTTPSTATUS } from "@/config/http.js";
import { ErrorCode } from "@/enums/error-code.js";
import { slugify } from "./tenant.schemas.js";
import type {
  CreateTenantInput,
  UpdateTenantInput,
  ListTenantsQuery,
  UpdateStatusInput,
} from "./tenant.schemas.js";
import type { ITenant } from "@/models/Tenant.model.js";
import type { IUser } from "@/models/User.model.js";
import type { ISubscriptionPlan } from "@/models/subscriptionPlan.model.js";
import { AppError } from "@/utils/AppError.js";
import { sendWelcomeEmail } from "@/mailers/mailer.js";
import { generateRawToken, hashToken } from "@/utils/crypto.js";
import type { Model } from "mongoose";
import bcrypt from "bcrypt";
import { SubscriptionStatus, UserRole } from "@/enums/index.js";

type ListTenantType = {
  tenants: ITenant[];
  pagination: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
};

export class TenantService {
  constructor(
    private readonly TenantModel: Model<ITenant>,
    private readonly UserModel: Model<IUser>,
    private readonly SubscriptionPlanModel: Model<ISubscriptionPlan>,
  ) {}

  // ── List ──────────────────────────────────────────────────────────────────

  async listTenants(query: ListTenantsQuery): Promise<ListTenantType> {
    const filter: Record<string, unknown> = {};

    if (query.status) {
      filter.subscriptionStatus = query.status;
    }

    if (query.search) {
      filter.$or = [
        { firmName: { $regex: query.search, $options: "i" } },
        { firmNameAr: { $regex: query.search, $options: "i" } },
        { adminEmail: { $regex: query.search, $options: "i" } },
        { slug: { $regex: query.search, $options: "i" } },
      ];
    }

    const skip = (query.page - 1) * query.limit;

    const [tenants, total] = await Promise.all([
      this.TenantModel.find(filter)
        .populate("subscriptionPlan", "name nameAr monthlyPrice annualPrice")
        .populate("governorate", "nameAr nameEn code")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(query.limit)
        .lean(),
      this.TenantModel.countDocuments(filter),
    ]);

    return {
      tenants,
      pagination: {
        total,
        page: query.page,
        limit: query.limit,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  // ── Get One ───────────────────────────────────────────────────────────────

  async getTenantById(id: string): Promise<ITenant> {
    // NOTE: intentionally uses findById (not find) — bypasses the soft-delete
    // pre('find') hook so Super Admin can inspect deleted tenants.
    const tenant = await this.TenantModel.findById(id)
      .populate(
        "subscriptionPlan",
        "name nameAr monthlyPrice annualPrice maxUsers maxActiveCases",
      )
      .populate("governorate", "nameAr nameEn code")
      .lean();

    if (!tenant) {
      throw new AppError(
        "Tenant not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
      );
    }

    return tenant;
  }

  // ── Create (Atomic: Tenant + FirmAdmin) ───────────────────────────────────

  async createTenant(
    data: CreateTenantInput,
  ): Promise<{ tenant: ITenant; adminUserId: mongoose.Types.ObjectId }> {
    // 1. Validate subscription plan
    const plan = await this.SubscriptionPlanModel.findById(
      data.subscriptionPlanId,
    ).lean();
    if (!plan || !plan.isActive) {
      throw new AppError(
        "Subscription plan not found or inactive.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
      );
    }

    // 2. Check email uniqueness across the entire platform
    //    (email is globally unique in the User collection)
    const emailInUse = await this.UserModel.findOne({
      email: data.adminEmail,
    }).lean();
    if (emailInUse) {
      throw new AppError(
        "A user with this email address already exists.",
        HTTPSTATUS.CONFLICT,
        ErrorCode.RESOURCE_ALREADY_EXISTS,
      );
    }

    // 3. Derive slug — always append timestamp to handle Arabic-only names
    //    and guarantee uniqueness without an extra DB round-trip
    const baseSlug = slugify(data.firmName);
    const slug = baseSlug ? `${baseSlug}-${Date.now()}` : `firm-${Date.now()}`;

    // 4. Compute trial expiry
    const trialEndsAt = new Date();
    trialEndsAt.setDate(trialEndsAt.getDate() + data.trialDays);

    // 5. Pre-generate email verification token (raw sent in email, hashed stored in DB)
    // const rawVerificationToken = generateRawToken();
    // const hashedVerificationToken = hashToken(rawVerificationToken);
    // const verificationExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24h

    // 6. Generate a temporary password (user will be prompted to change on first login)
    //    Raw value is emailed. UserSchema pre-save hook hashes it before storage.
    const tempPassword = crypto.randomBytes(10).toString("base64url");
    const hashedTempPassword = await bcrypt.hash(tempPassword, 12); // hashed by UserSchema pre-save hook

    // 7. Atomic transaction: Tenant → User → back-patch adminUserId
    const session = await mongoose.startSession();
    session.startTransaction();

    let tenant;
    let firmAdminUser;

    try {
      // 7a. Create Tenant with a temporary placeholder ObjectId for adminUserId
      //     We need the Tenant _id first so we can assign tenant: tenantDoc._id on the User
      const tempAdminId = new mongoose.Types.ObjectId();

      const [tenantDoc] = await this.TenantModel.create(
        [
          {
            firmName: data.firmName,
            firmNameAr: data.firmNameAr,
            slug,
            adminEmail: data.adminEmail,
            adminName: `${data.adminFirstName} ${data.adminLastName}`,
            adminUserId: tempAdminId, // back-patched in step 7c
            phone: data.adminPhone ?? "",
            subscriptionPlan: data.subscriptionPlanId,
            subscriptionStatus: SubscriptionStatus.TRIAL,
            trialEndsAt,
          },
        ],
        { session },
      );

      // 7b. Create FirmAdmin User, scoped to this new Tenant
      const [userDoc] = await this.UserModel.create(
        [
          {
            tenant: tenantDoc!._id,
            firstName: data.adminFirstName,
            lastName: data.adminLastName,
            email: data.adminEmail,
            phone: data.adminPhone ?? "",
            password: hashedTempPassword, // hashed by pre-save hook
            role: UserRole.FIRM_ADMIN,
            isEmailVerified: true, // Admin email is implicitly verified since they receive the welcome email at this address
            emailVerificationToken: null,
            emailVerificationExpires: null,
          },
        ],
        { session },
      );

      // 7c. Back-patch Tenant.adminUserId with the real User ObjectId
      tenantDoc!.adminUserId = userDoc!._id as mongoose.Types.ObjectId;
      await tenantDoc!.save({ session });

      await session.commitTransaction();

      tenant = tenantDoc as ITenant;
      firmAdminUser = userDoc;

      await sendWelcomeEmail(data.adminEmail, data.firmName, tempPassword);
    } catch (err) {
      await session.abortTransaction();
      throw err;
    } finally {
      session.endSession();
    }

    return {
      tenant,
      adminUserId: firmAdminUser!._id,
    };
  }

  // ── Update ────────────────────────────────────────────────────────────────

  async updateTenant(id: string, data: UpdateTenantInput): Promise<ITenant> {
    // findById bypasses the soft-delete pre('find') hook — intentional
    const tenant = await this.TenantModel.findById(id);

    if (!tenant) {
      throw new AppError(
        "Tenant not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
      );
    }

    if (data.firmName !== undefined) {
      tenant.firmName = data.firmName;
      // Re-slug on name change: only update if new slug doesn't conflict
      const newBaseSlug = slugify(data.firmName);
      if (newBaseSlug) {
        const conflict = await this.TenantModel.findOne({
          slug: newBaseSlug,
          _id: { $ne: id },
          isDeleted: false,
        }).lean();
        if (!conflict) tenant.slug = newBaseSlug;
      }
    }

    if (data.firmNameAr !== undefined) tenant.firmNameAr = data.firmNameAr;
    if (data.phone !== undefined) tenant.phone = data.phone;
    if (data.address !== undefined) tenant.address = data.address;

    if (data.subscriptionPlanId !== undefined) {
      const plan = await this.SubscriptionPlanModel.findById(
        data.subscriptionPlanId,
      ).lean();
      if (!plan || !plan.isActive) {
        throw new AppError(
          "Subscription plan not found or inactive.",
          HTTPSTATUS.NOT_FOUND,
          ErrorCode.RESOURCE_NOT_FOUND,
        );
      }
      tenant.subscriptionPlan = new mongoose.Types.ObjectId(
        data.subscriptionPlanId,
      );
    }

    if (data.subscriptionEnd !== undefined) {
      tenant.subscriptionEnd = new Date(data.subscriptionEnd);
    }

    await tenant.save();
    return tenant.toObject();
  }

  // ── Update Status ─────────────────────────────────────────────────────────

  async updateTenantStatus(
    id: string,
    data: UpdateStatusInput,
  ): Promise<ITenant> {
    const tenant = await this.TenantModel.findById(id);

    if (!tenant) {
      throw new AppError(
        "Tenant not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
      );
    }

    tenant.subscriptionStatus = data.status;

    // When activating, set subscriptionStart if it hasn't been set
    if (
      data.status === SubscriptionStatus.ACTIVE &&
      !tenant.subscriptionStart
    ) {
      tenant.subscriptionStart = new Date();
    }

    // When suspending/cancelling, mark tenant as inactive
    if (
      data.status === SubscriptionStatus.SUSPENDED ||
      data.status === SubscriptionStatus.CANCELLED
    ) {
      tenant.isActive = false;
    } else {
      tenant.isActive = true;
    }

    await tenant.save();
    return tenant.toObject();
  }

  // ── Soft Delete ───────────────────────────────────────────────────────────

  async deleteTenant(id: string): Promise<void> {
    const tenant = await this.TenantModel.findById(id);

    if (!tenant) {
      throw new AppError(
        "Tenant not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
      );
    }

    if (tenant.isDeleted) {
      throw new AppError(
        "Tenant has already been deleted.",
        HTTPSTATUS.CONFLICT,
        ErrorCode.RESOURCE_NOT_FOUND,
      );
    }

    tenant.isDeleted = true;
    tenant.deletedAt = new Date();
    tenant.isActive = false;
    tenant.subscriptionStatus = SubscriptionStatus.CANCELLED;

    await tenant.save();

    // NOTE: In a production deployment, queue a background job here to:
    //   1. Revoke all active refresh tokens for users of this tenant
    //   2. Apply data retention policy (Sprint 8/12)
  }
}
