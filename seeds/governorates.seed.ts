/**
 * seeds/governorates.seed.ts
 *
 * Seeds all 27 Egyptian governorates.
 * Idempotent — safe to run multiple times. Uses upsert on `code`.
 *
 * Run: npm run seed:governorates
 * Run order: FIRST (courts and departments depend on these IDs)
 */

import mongoose from "mongoose";
import { Governorate } from "@/models/governorate.model.js";
import { env } from "@/config/env.js";

const GOVERNORATES = [
  { nameAr: "القاهرة", nameEn: "Cairo", code: "CAI" },
  { nameAr: "الإسكندرية", nameEn: "Alexandria", code: "ALX" },
  { nameAr: "الجيزة", nameEn: "Giza", code: "GIZ" },
  { nameAr: "قليوبية", nameEn: "Qalyubia", code: "QAL" },
  { nameAr: "الشرقية", nameEn: "Sharkia", code: "SHA" },
  { nameAr: "الدقهلية", nameEn: "Dakahlia", code: "DAK" },
  { nameAr: "الغربية", nameEn: "Gharbia", code: "GHA" },
  { nameAr: "المنوفية", nameEn: "Monufia", code: "MON" },
  { nameAr: "البحيرة", nameEn: "Beheira", code: "BEH" },
  { nameAr: "كفر الشيخ", nameEn: "Kafr El Sheikh", code: "KFS" },
  { nameAr: "دمياط", nameEn: "Damietta", code: "DAM" },
  { nameAr: "بورسعيد", nameEn: "Port Said", code: "POR" },
  { nameAr: "الإسماعيلية", nameEn: "Ismailia", code: "ISM" },
  { nameAr: "السويس", nameEn: "Suez", code: "SUE" },
  { nameAr: "شمال سيناء", nameEn: "North Sinai", code: "NSI" },
  { nameAr: "جنوب سيناء", nameEn: "South Sinai", code: "SSI" },
  { nameAr: "البحر الأحمر", nameEn: "Red Sea", code: "RED" },
  { nameAr: "الفيوم", nameEn: "Faiyum", code: "FAI" },
  { nameAr: "بني سويف", nameEn: "Beni Suef", code: "BES" },
  { nameAr: "المنيا", nameEn: "Minya", code: "MIN" },
  { nameAr: "أسيوط", nameEn: "Asyut", code: "ASY" },
  { nameAr: "سوهاج", nameEn: "Sohag", code: "SOH" },
  { nameAr: "قنا", nameEn: "Qena", code: "QEN" },
  { nameAr: "الأقصر", nameEn: "Luxor", code: "LUX" },
  { nameAr: "أسوان", nameEn: "Aswan", code: "ASW" },
  { nameAr: "الوادي الجديد", nameEn: "New Valley", code: "WAD" },
  { nameAr: "مطروح", nameEn: "Matrouh", code: "MAT" },
] as const;

async function seed(): Promise<void> {
  await mongoose.connect(env.MONGODB_URI);
  console.log("🌱 Seeding governorates...");

  let upserted = 0;
  let unchanged = 0;

  for (const gov of GOVERNORATES) {
    const result = await Governorate.updateOne(
      { code: gov.code },
      { $set: gov },
      { upsert: true },
    );
    if (result.upsertedCount > 0) upserted++;
    else unchanged++;
  }

  console.log(
    `✅ Governorates complete — ${upserted} inserted, ${unchanged} unchanged (total: ${GOVERNORATES.length})`,
  );

  await mongoose.disconnect();
}

seed().catch((err: unknown) => {
  console.error("❌ Governorate seed failed:", err);
  process.exit(1);
});
