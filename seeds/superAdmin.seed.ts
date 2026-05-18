/**
 * seeds/superAdmin.seed.ts
 *
 * Seeds the super admin user.
 * Idempotent — safe to run multiple times.
 *
 * Run: npm run seed:superAdmin
 * Run order: LAST (depends on env vars and SuperAdmin model)
 */

import mongoose from "mongoose";
import { SuperAdmin, type ISuperAdmin } from "@/models/SuperAdmin.model.js";
import { env } from "@/config/env.js";
import bcrypt from "bcrypt";

async function seed(): Promise<void> {
  const admin: Partial<ISuperAdmin> = {
    email: env.SUPER_ADMIN_EMAIL,
    password: await bcrypt.hash(env.SUPER_ADMIN_PASSWORD, 12),
    name: "Super Admin",
    twoFactorEnabled: false,
    twoFactorSecret: null,
    refreshTokens: [],
  };

  await mongoose.connect(env.MONGODB_URI);
  console.log("🌱 Seeding super admin...");

  const result = await SuperAdmin.updateOne(
    { email: env.SUPER_ADMIN_EMAIL },
    { $set: { ...admin } },
    { upsert: true },
  );

  console.log(`✅ Super admin seeding complete `);

  await mongoose.disconnect();
}

seed().catch((err: unknown) => {
  console.error("❌ Super admin seed failed:", err);
  process.exit(1);
});
