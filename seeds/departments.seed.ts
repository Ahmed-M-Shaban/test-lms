/**
 * seeds/departments.seed.ts
 *
 * Seeds representative دوائر (circuits/departments) for major courts.
 * Idempotent — safe to run multiple times.
 *
 * Run: npm run seed:departments
 * PREREQUISITE: Run seed:courts (and seed:governorates) first.
 */

import mongoose from "mongoose";
import { Court } from "@/models/court.model.js";
import { Department } from "@/models/department.model.js";
import { env } from "@/config/env.js";

interface DeptEntry {
  nameAr: string;
  specialization?: string;
}

interface CourtDeptGroup {
  courtNameAr: string;
  departments: DeptEntry[];
}

const DEPARTMENTS_DATA: CourtDeptGroup[] = [
  {
    courtNameAr: "محكمة جنوب القاهرة الابتدائية",
    departments: [
      { nameAr: "الدائرة المدنية الأولى", specialization: "مدني" },
      { nameAr: "الدائرة المدنية الثانية", specialization: "مدني" },
      { nameAr: "الدائرة التجارية", specialization: "تجاري" },
      { nameAr: "الدائرة العمالية", specialization: "عمالي" },
      { nameAr: "دائرة الأحوال الشخصية", specialization: "أحوال شخصية" },
      { nameAr: "الدائرة الجنائية", specialization: "جنائي" },
      { nameAr: "دائرة الإيجارات", specialization: "إيجارات" },
    ],
  },
  {
    courtNameAr: "محكمة شمال القاهرة الابتدائية",
    departments: [
      { nameAr: "الدائرة المدنية", specialization: "مدني" },
      { nameAr: "الدائرة التجارية", specialization: "تجاري" },
      { nameAr: "الدائرة الجنائية", specialization: "جنائي" },
      { nameAr: "دائرة الأحوال الشخصية", specialization: "أحوال شخصية" },
    ],
  },
  {
    courtNameAr: "محكمة استئناف القاهرة",
    departments: [
      { nameAr: "الدائرة المدنية والتجارية", specialization: "مدني / تجاري" },
      { nameAr: "دائرة الأحوال الشخصية", specialization: "أحوال شخصية" },
      { nameAr: "الدائرة الجنائية", specialization: "جنائي" },
      { nameAr: "الدائرة العمالية", specialization: "عمالي" },
    ],
  },
  {
    courtNameAr: "محكمة النقض",
    departments: [
      { nameAr: "الدائرة المدنية والتجارية", specialization: "مدني / تجاري" },
      { nameAr: "الدائرة الجنائية", specialization: "جنائي" },
      { nameAr: "دائرة الأحوال الشخصية", specialization: "أحوال شخصية" },
      { nameAr: "الدائرة العمالية", specialization: "عمالي" },
    ],
  },
  {
    courtNameAr: "محكمة الإسكندرية الابتدائية",
    departments: [
      { nameAr: "الدائرة المدنية", specialization: "مدني" },
      { nameAr: "الدائرة التجارية", specialization: "تجاري" },
      { nameAr: "دائرة الأحوال الشخصية", specialization: "أحوال شخصية" },
      { nameAr: "الدائرة الجنائية", specialization: "جنائي" },
    ],
  },
  {
    courtNameAr: "محكمة استئناف الإسكندرية",
    departments: [
      { nameAr: "الدائرة المدنية والتجارية", specialization: "مدني / تجاري" },
      { nameAr: "الدائرة الجنائية", specialization: "جنائي" },
    ],
  },
  {
    courtNameAr: "محكمة الجيزة الابتدائية",
    departments: [
      { nameAr: "الدائرة المدنية", specialization: "مدني" },
      { nameAr: "الدائرة التجارية", specialization: "تجاري" },
      { nameAr: "دائرة الأحوال الشخصية", specialization: "أحوال شخصية" },
      { nameAr: "الدائرة الجنائية", specialization: "جنائي" },
    ],
  },
  {
    courtNameAr: "محكمة القضاء الإداري بالقاهرة",
    departments: [
      { nameAr: "الدائرة الأولى", specialization: "إداري" },
      { nameAr: "الدائرة الثانية", specialization: "إداري" },
      { nameAr: "دائرة المنازعات التعاقدية", specialization: "إداري - تعاقدي" },
    ],
  },
  {
    courtNameAr: "محكمة المنصورة الابتدائية",
    departments: [
      { nameAr: "الدائرة المدنية", specialization: "مدني" },
      { nameAr: "الدائرة التجارية", specialization: "تجاري" },
      { nameAr: "دائرة الأحوال الشخصية", specialization: "أحوال شخصية" },
    ],
  },
  {
    courtNameAr: "محكمة طنطا الابتدائية",
    departments: [
      { nameAr: "الدائرة المدنية", specialization: "مدني" },
      { nameAr: "الدائرة التجارية", specialization: "تجاري" },
      { nameAr: "دائرة الأحوال الشخصية", specialization: "أحوال شخصية" },
    ],
  },
];

async function seed(): Promise<void> {
  await mongoose.connect(env.MONGODB_URI);
  console.log("🌱 Seeding departments...");

  let upserted = 0;
  let unchanged = 0;
  let skipped = 0;

  for (const group of DEPARTMENTS_DATA) {
    const court = await Court.findOne({ nameAr: group.courtNameAr }).lean();

    if (!court) {
      console.warn(
        `⚠️  Court not found: "${group.courtNameAr}" — skipping ${group.departments.length} departments`,
      );
      skipped += group.departments.length;
      continue;
    }

    for (const dept of group.departments) {
      const result = await Department.updateOne(
        { nameAr: dept.nameAr, court: court._id },
        {
          $set: {
            nameAr: dept.nameAr,
            court: court._id,
            specialization: dept.specialization ?? "",
          },
        },
        { upsert: true },
      );

      if (result.upsertedCount > 0) upserted++;
      else unchanged++;
    }
  }

  console.log(
    `✅ Departments complete — ${upserted} inserted, ${unchanged} unchanged, ${skipped} skipped`,
  );

  await mongoose.disconnect();
}

seed().catch((err: unknown) => {
  console.error("❌ Departments seed failed:", err);
  process.exit(1);
});
