/**
 * modules/subscriptionPlans/plan.service.ts
 *
 * All business logic for SubscriptionPlan management.
 * Instantiated once inside plan.module.ts — never exported as a singleton.
 */

import { type ISubscriptionPlan } from "@/models/subscriptionPlan.model.js";
import { type ITenant } from "@/models/Tenant.model.js";
import { AppError } from "@/utils/AppError.js";
import { HTTPSTATUS } from "@/config/http.js";
import { ErrorCode } from "@/enums/error-code.js";
import type { CreatePlanInput, UpdatePlanInput } from "./plan.schemas.js";
import type { Model } from "mongoose";
import { SubscriptionStatus } from "@/enums/index.js";

export class PlanService {
  constructor(
    private readonly subscriptionPlanModel: Model<ISubscriptionPlan>,
    private readonly tenantModel: Model<ITenant>,
  ) {}

  // ── List ──────────────────────────────────────────────────────────────────

  async listPlans(): Promise<ISubscriptionPlan[]> {
    return this.subscriptionPlanModel.find().sort({ monthlyPrice: 1 }).lean();
  }

  // ── Get One ───────────────────────────────────────────────────────────────

  async getPlanById(id: string): Promise<ISubscriptionPlan> {
    const plan = await this.subscriptionPlanModel.findById(id).lean();

    if (!plan) {
      throw new AppError(
        "Subscription plan not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
      );
    }

    return plan;
  }

  // ── Create ────────────────────────────────────────────────────────────────

  async createPlan(data: CreatePlanInput): Promise<ISubscriptionPlan> {
    // Enforce name uniqueness (the model has a unique index, but a graceful
    // error message here is better UX than a Mongo duplicate key crash)
    const existing = await this.subscriptionPlanModel
      .findOne({ name: data.name })
      .lean();

    if (existing) {
      throw new AppError(
        `A plan with the name "${data.name}" already exists.`,
        HTTPSTATUS.CONFLICT,
        ErrorCode.RESOURCE_ALREADY_EXISTS,
      );
    }

    // If this new plan is marked isDefault, unset any existing default
    if (data.isDefault) {
      await this.subscriptionPlanModel.updateMany(
        { isDefault: true },
        { $set: { isDefault: false } },
      );
    }

    const plan = await this.subscriptionPlanModel.create(data);
    return plan;
  }

  // ── Update ────────────────────────────────────────────────────────────────

  async updatePlan(
    id: string,
    data: UpdatePlanInput,
  ): Promise<ISubscriptionPlan> {
    // If promoting this plan to default, demote any current default first
    if (data.isDefault === true) {
      await this.subscriptionPlanModel.updateMany(
        { _id: { $ne: id }, isDefault: true },
        { $set: { isDefault: false } },
      );
    }

    const plan = await this.subscriptionPlanModel
      .findByIdAndUpdate(
        id,
        { $set: data },
        { returnDocument: "after", runValidators: true },
      )
      .lean();

    if (!plan) {
      throw new AppError(
        "Subscription plan not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
      );
    }

    return plan;
  }

  // ── Delete ────────────────────────────────────────────────────────────────

  async deletePlan(id: string): Promise<void> {
    // Guard: cannot hard-delete a plan that has active tenants subscribed to it
    const activeSubscriber = await this.tenantModel
      .findOne({
        subscriptionPlan: id,
        subscriptionStatus: SubscriptionStatus.ACTIVE,
      })
      .lean();

    if (activeSubscriber) {
      throw new AppError(
        "Cannot delete a plan that has active tenants. Deactivate the plan (isActive: false) instead.",
        HTTPSTATUS.CONFLICT,
        ErrorCode.RESOURCE_IN_USE,
      );
    }

    const plan = await this.subscriptionPlanModel.findByIdAndDelete(id).lean();

    if (!plan) {
      throw new AppError(
        "Subscription plan not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
      );
    }
  }
}
