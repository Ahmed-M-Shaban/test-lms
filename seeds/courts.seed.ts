/**
 * seeds/courts.seed.ts
 *
 * Seeds Egyptian courts, mapped to governorates by code.
 * Idempotent — safe to run multiple times.
 *
 * Run: npm run seed:courts
 * PREREQUISITE: Run seed:governorates first.
 */

import mongoose from "mongoose";
import { Governorate } from "@/models/governorate.model.js";
import { Court } from "@/models/court.model.js";
import type { CourtType } from "@/models/court.model.js";
import { env } from "@/config/env.js";

interface CourtSeedEntry {
  gov: string;
  nameAr: string;
  nameEn?: string;
  courtType: CourtType;
}

const COURTS_DATA: CourtSeedEntry[] = [
  // ── القاهرة ────────────────────────────────────────────────────────────
  {
    gov: "CAI",
    nameAr: "محكمة جنوب القاهرة الابتدائية",
    nameEn: "South Cairo Primary Court",
    courtType: "ابتدائي",
  },
  {
    gov: "CAI",
    nameAr: "محكمة شمال القاهرة الابتدائية",
    nameEn: "North Cairo Primary Court",
    courtType: "ابتدائي",
  },
  {
    gov: "CAI",
    nameAr: "محكمة وسط القاهرة الجزئية",
    nameEn: "Central Cairo Partial Court",
    courtType: "جزئي",
  },
  {
    gov: "CAI",
    nameAr: "محكمة استئناف القاهرة",
    nameEn: "Cairo Court of Appeal",
    courtType: "استئناف",
  },
  {
    gov: "CAI",
    nameAr: "محكمة النقض",
    nameEn: "Court of Cassation",
    courtType: "نقض",
  },
  {
    gov: "CAI",
    nameAr: "محكمة القضاء الإداري بالقاهرة",
    nameEn: "Cairo Administrative Court",
    courtType: "إداري",
  },
  {
    gov: "CAI",
    nameAr: "المحكمة الدستورية العليا",
    nameEn: "Supreme Constitutional Court",
    courtType: "دستوري",
  },
  {
    gov: "CAI",
    nameAr: "محكمة القاهرة الاقتصادية",
    nameEn: "Cairo Economic Court",
    courtType: "تجاري",
  },
  {
    gov: "CAI",
    nameAr: "محكمة القاهرة العمالية",
    nameEn: "Cairo Labour Court",
    courtType: "عمالي",
  },

  // ── الجيزة ─────────────────────────────────────────────────────────────
  {
    gov: "GIZ",
    nameAr: "محكمة الجيزة الابتدائية",
    nameEn: "Giza Primary Court",
    courtType: "ابتدائي",
  },
  {
    gov: "GIZ",
    nameAr: "محكمة الجيزة الجزئية",
    nameEn: "Giza Partial Court",
    courtType: "جزئي",
  },
  {
    gov: "GIZ",
    nameAr: "محكمة استئناف القاهرة - دائرة الجيزة",
    nameEn: "Cairo Appeal Court – Giza Circuit",
    courtType: "استئناف",
  },

  // ── الإسكندرية ─────────────────────────────────────────────────────────
  {
    gov: "ALX",
    nameAr: "محكمة الإسكندرية الابتدائية",
    nameEn: "Alexandria Primary Court",
    courtType: "ابتدائي",
  },
  {
    gov: "ALX",
    nameAr: "محكمة الإسكندرية الجزئية",
    nameEn: "Alexandria Partial Court",
    courtType: "جزئي",
  },
  {
    gov: "ALX",
    nameAr: "محكمة استئناف الإسكندرية",
    nameEn: "Alexandria Court of Appeal",
    courtType: "استئناف",
  },
  {
    gov: "ALX",
    nameAr: "محكمة القضاء الإداري بالإسكندرية",
    nameEn: "Alexandria Administrative Court",
    courtType: "إداري",
  },

  // ── قليوبية ───────────────────────────────────────────────────────────
  {
    gov: "QAL",
    nameAr: "محكمة بنها الابتدائية",
    nameEn: "Banha Primary Court",
    courtType: "ابتدائي",
  },
  {
    gov: "QAL",
    nameAr: "محكمة بنها الجزئية",
    nameEn: "Banha Partial Court",
    courtType: "جزئي",
  },

  // ── الشرقية ───────────────────────────────────────────────────────────
  {
    gov: "SHA",
    nameAr: "محكمة الزقازيق الابتدائية",
    nameEn: "Zagazig Primary Court",
    courtType: "ابتدائي",
  },
  {
    gov: "SHA",
    nameAr: "محكمة الزقازيق الجزئية",
    nameEn: "Zagazig Partial Court",
    courtType: "جزئي",
  },
  {
    gov: "SHA",
    nameAr: "محكمة استئناف الزقازيق",
    nameEn: "Zagazig Court of Appeal",
    courtType: "استئناف",
  },

  // ── الدقهلية ──────────────────────────────────────────────────────────
  {
    gov: "DAK",
    nameAr: "محكمة المنصورة الابتدائية",
    nameEn: "Mansoura Primary Court",
    courtType: "ابتدائي",
  },
  {
    gov: "DAK",
    nameAr: "محكمة المنصورة الجزئية",
    nameEn: "Mansoura Partial Court",
    courtType: "جزئي",
  },
  {
    gov: "DAK",
    nameAr: "محكمة استئناف المنصورة",
    nameEn: "Mansoura Court of Appeal",
    courtType: "استئناف",
  },

  // ── الغربية ───────────────────────────────────────────────────────────
  {
    gov: "GHA",
    nameAr: "محكمة طنطا الابتدائية",
    nameEn: "Tanta Primary Court",
    courtType: "ابتدائي",
  },
  {
    gov: "GHA",
    nameAr: "محكمة طنطا الجزئية",
    nameEn: "Tanta Partial Court",
    courtType: "جزئي",
  },
  {
    gov: "GHA",
    nameAr: "محكمة استئناف طنطا",
    nameEn: "Tanta Court of Appeal",
    courtType: "استئناف",
  },

  // ── المنوفية ──────────────────────────────────────────────────────────
  {
    gov: "MON",
    nameAr: "محكمة شبين الكوم الابتدائية",
    nameEn: "Shibin El Kom Primary Court",
    courtType: "ابتدائي",
  },
  {
    gov: "MON",
    nameAr: "محكمة شبين الكوم الجزئية",
    nameEn: "Shibin El Kom Partial Court",
    courtType: "جزئي",
  },

  // ── البحيرة ───────────────────────────────────────────────────────────
  {
    gov: "BEH",
    nameAr: "محكمة دمنهور الابتدائية",
    nameEn: "Damanhur Primary Court",
    courtType: "ابتدائي",
  },
  {
    gov: "BEH",
    nameAr: "محكمة دمنهور الجزئية",
    nameEn: "Damanhur Partial Court",
    courtType: "جزئي",
  },

  // ── كفر الشيخ ─────────────────────────────────────────────────────────
  {
    gov: "KFS",
    nameAr: "محكمة كفر الشيخ الابتدائية",
    nameEn: "Kafr El Sheikh Primary Court",
    courtType: "ابتدائي",
  },
  {
    gov: "KFS",
    nameAr: "محكمة كفر الشيخ الجزئية",
    nameEn: "Kafr El Sheikh Partial Court",
    courtType: "جزئي",
  },

  // ── دمياط ─────────────────────────────────────────────────────────────
  {
    gov: "DAM",
    nameAr: "محكمة دمياط الابتدائية",
    nameEn: "Damietta Primary Court",
    courtType: "ابتدائي",
  },
  {
    gov: "DAM",
    nameAr: "محكمة دمياط الجزئية",
    nameEn: "Damietta Partial Court",
    courtType: "جزئي",
  },

  // ── بورسعيد ───────────────────────────────────────────────────────────
  {
    gov: "POR",
    nameAr: "محكمة بورسعيد الابتدائية",
    nameEn: "Port Said Primary Court",
    courtType: "ابتدائي",
  },
  {
    gov: "POR",
    nameAr: "محكمة بورسعيد الجزئية",
    nameEn: "Port Said Partial Court",
    courtType: "جزئي",
  },

  // ── الإسماعيلية ───────────────────────────────────────────────────────
  {
    gov: "ISM",
    nameAr: "محكمة الإسماعيلية الابتدائية",
    nameEn: "Ismailia Primary Court",
    courtType: "ابتدائي",
  },

  // ── السويس ────────────────────────────────────────────────────────────
  {
    gov: "SUE",
    nameAr: "محكمة السويس الابتدائية",
    nameEn: "Suez Primary Court",
    courtType: "ابتدائي",
  },

  // ── الفيوم ────────────────────────────────────────────────────────────
  {
    gov: "FAI",
    nameAr: "محكمة الفيوم الابتدائية",
    nameEn: "Faiyum Primary Court",
    courtType: "ابتدائي",
  },
  {
    gov: "FAI",
    nameAr: "محكمة الفيوم الجزئية",
    nameEn: "Faiyum Partial Court",
    courtType: "جزئي",
  },

  // ── بني سويف ──────────────────────────────────────────────────────────
  {
    gov: "BES",
    nameAr: "محكمة بني سويف الابتدائية",
    nameEn: "Beni Suef Primary Court",
    courtType: "ابتدائي",
  },

  // ── المنيا ────────────────────────────────────────────────────────────
  {
    gov: "MIN",
    nameAr: "محكمة المنيا الابتدائية",
    nameEn: "Minya Primary Court",
    courtType: "ابتدائي",
  },
  {
    gov: "MIN",
    nameAr: "محكمة استئناف المنيا",
    nameEn: "Minya Court of Appeal",
    courtType: "استئناف",
  },

  // ── أسيوط ─────────────────────────────────────────────────────────────
  {
    gov: "ASY",
    nameAr: "محكمة أسيوط الابتدائية",
    nameEn: "Asyut Primary Court",
    courtType: "ابتدائي",
  },
  {
    gov: "ASY",
    nameAr: "محكمة استئناف أسيوط",
    nameEn: "Asyut Court of Appeal",
    courtType: "استئناف",
  },

  // ── سوهاج ─────────────────────────────────────────────────────────────
  {
    gov: "SOH",
    nameAr: "محكمة سوهاج الابتدائية",
    nameEn: "Sohag Primary Court",
    courtType: "ابتدائي",
  },

  // ── قنا ───────────────────────────────────────────────────────────────
  {
    gov: "QEN",
    nameAr: "محكمة قنا الابتدائية",
    nameEn: "Qena Primary Court",
    courtType: "ابتدائي",
  },

  // ── الأقصر ────────────────────────────────────────────────────────────
  {
    gov: "LUX",
    nameAr: "محكمة الأقصر الابتدائية",
    nameEn: "Luxor Primary Court",
    courtType: "ابتدائي",
  },

  // ── أسوان ─────────────────────────────────────────────────────────────
  {
    gov: "ASW",
    nameAr: "محكمة أسوان الابتدائية",
    nameEn: "Aswan Primary Court",
    courtType: "ابتدائي",
  },

  // ── شمال سيناء ────────────────────────────────────────────────────────
  {
    gov: "NSI",
    nameAr: "محكمة العريش الابتدائية",
    nameEn: "Arish Primary Court",
    courtType: "ابتدائي",
  },

  // ── جنوب سيناء ────────────────────────────────────────────────────────
  {
    gov: "SSI",
    nameAr: "محكمة الطور الابتدائية",
    nameEn: "El Tor Primary Court",
    courtType: "ابتدائي",
  },
];

async function seed(): Promise<void> {
  await mongoose.connect(env.MONGODB_URI);
  console.log("🌱 Seeding courts...");

  // Build governorate code → ObjectId lookup map
  const govDocs = await Governorate.find().lean();
  if (govDocs.length === 0) {
    console.error(
      "❌ No governorates found. Run `npm run seed:governorates` first.",
    );
    await mongoose.disconnect();
    process.exit(1);
  }

  const govMap = new Map(govDocs.map((g) => [g.code, g._id]));

  let upserted = 0;
  let unchanged = 0;
  let skipped = 0;

  for (const court of COURTS_DATA) {
    const governorateId = govMap.get(court.gov);

    if (!governorateId) {
      console.warn(
        `⚠️  Governorate code "${court.gov}" not found — skipping "${court.nameAr}"`,
      );
      skipped++;
      continue;
    }

    const result = await Court.updateOne(
      { nameAr: court.nameAr, governorate: governorateId },
      {
        $set: {
          nameAr: court.nameAr,
          nameEn: court.nameEn ?? "",
          governorate: governorateId,
          courtType: court.courtType,
        },
      },
      { upsert: true },
    );

    if (result.upsertedCount > 0) upserted++;
    else unchanged++;
  }

  console.log(
    `✅ Courts complete — ${upserted} inserted, ${unchanged} unchanged, ${skipped} skipped (total data entries: ${COURTS_DATA.length})`,
  );

  await mongoose.disconnect();
}

seed().catch((err: unknown) => {
  console.error("❌ Courts seed failed:", err);
  process.exit(1);
});
