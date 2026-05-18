/**
 * modules/lookup/lookup.service.ts
 *
 * Read-only service for global reference data (Governorates, Courts, Departments).
 * No tenant filter — these are platform-wide collections.
 * Any authenticated user may read this data.
 */

import { type IGovernorate } from "@/models/governorate.model.js";
import { type ICourt } from "@/models/court.model.js";
import { type IDepartment } from "@/models/department.model.js";
import type { Model } from "mongoose";

export class LookupService {
  constructor(
    private readonly GovernorateModel: Model<IGovernorate>,
    private readonly CourtModel: Model<ICourt>,
    private readonly DepartmentModel: Model<IDepartment>,
  ) {}

  // ── Governorates ──────────────────────────────────────────────────────────

  async getGovernorates(): Promise<
    Pick<IGovernorate, "nameAr" | "nameEn" | "code">[]
  > {
    return this.GovernorateModel.find({ isActive: true })
      .select("nameAr nameEn code")
      .sort({ nameAr: 1 })
      .lean();
  }

  // ── Courts ────────────────────────────────────────────────────────────────

  async getCourts(governorateId?: string): Promise<ICourt[]> {
    const filter: Record<string, unknown> = { isActive: true };

    if (governorateId) {
      filter.governorate = governorateId;
    }

    return this.CourtModel.find(filter)
      .populate("governorate", "nameAr nameEn code")
      .select("nameAr nameEn courtType governorate")
      .sort({ nameAr: 1 })
      .lean();
  }

  // ── Departments ───────────────────────────────────────────────────────────

  async getDepartments(courtId?: string): Promise<IDepartment[]> {
    const filter: Record<string, unknown> = { isActive: true };

    if (courtId) {
      filter.court = courtId;
    }

    return this.DepartmentModel.find(filter)
      .populate({
        path: "court",
        select: "nameAr courtType",
        populate: {
          path: "governorate",
          select: "nameAr code",
        },
      })
      .select("nameAr nameEn specialization court")
      .sort({ nameAr: 1 })
      .lean();
  }
}
