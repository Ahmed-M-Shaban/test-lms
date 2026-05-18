import express from "express";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import cors from "cors";
import passport from "./config/passport.js";
import { env } from "./config/env.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { AppError } from "./utils/AppError.js";
import { HTTPSTATUS } from "./config/http.js";

// ── Module routers ────────────────────────────────────────────────────────────
import { AuthModule } from "./modules/auth/auth.module.js";
import { PlanModule } from "./modules/subscriptionPlans/plan.module.js";
import { LookupModule } from "./modules/lookup/lookup.module.js";
import { TenantModule } from "./modules/tenant/tenant.module.js";
import { UserModule } from "./modules/users/user.module.js";
import { ClientModule } from "./modules/clients/client.module.js";
import { PoaModule } from "./modules/powerOfAttorney/poa.module.js";
import { CaseModule } from "./modules/cases/case.module.js";
import { SessionModule } from "./modules/session/session.module.js";
import { TaskModule } from "./modules/tasks/task.module.js";
import { PaymentModule } from "./modules/payment/payment.module.js";
import { WebhookModule } from "./modules/webhooks/webhook.module.js";
import { PaymobModule } from "./modules/paymob/paymob.module.js";
import { DashboardModule } from "./modules/dashboard/client.module.js";

const app = express();

// ── Security middleware ───────────────────────────────────────────────────────
app.use(helmet());
app.use(
  cors({
    origin: env.CLIENT_URL,
    credentials: true, // required for HttpOnly cookies to work cross-origin
  }),
);

// ── Body parsing ──────────────────────────────────────────────────────────────
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser(env.COOKIE_SECRET));

// ── Passport (JWT cookie strategy) ───────────────────────────────────────────
app.use(passport.initialize());

// ── Health check ──────────────────────────────────────────────────────────────
app.get("/api/v1/health", (_req, res) => {
  res.status(HTTPSTATUS.OK).json({
    status: "ok",
    version: "1.0.0",
    timestamp: new Date().toISOString(),
  });
});

// ── API routes ────────────────────────────────────────────────────────────────
app.use("/api/v1/auth", AuthModule.getRouter());
app.use("/api/v1/super-admin/plans", PlanModule.getRouter());
app.use("/api/v1/super-admin/tenants", TenantModule.getRouter());
app.use("/api/v1/users", UserModule.getRouter());
app.use("/api/v1/clients", ClientModule.getRouter());
app.use("/api/v1/poas", PoaModule.getRouter());
// ── CRITICAL INITIALIZATION ORDER (§4.29 — Sprint 7 update) ─────────────────
//
// The initialization order below is separate from the Express mount order.
// Singletons must be created in the correct dependency sequence BEFORE mounting.
//
// INITIALIZATION SEQUENCE (singleton creation):
//
//   Step 1 — PaymentModule.getRouter()
//      Creates the PaymentService singleton. Must run BEFORE CaseModule.getRouter()
//      so that CaseModule can call PaymentModule.getService() to wire the nested
//      GET /cases/:caseId/payments and GET /cases/:caseId/financials routes.
//
//   Step 2 — TaskModule.getRouter()
//      Creates the TaskService singleton. Must run BEFORE CaseModule.getRouter()
//      so that CaseModule can call TaskModule.getService() to wire the nested
//      GET /cases/:caseId/tasks route.
//
//   Step 3 — CaseModule.getRouter()
//      Creates the CaseService singleton (lazy init — safe).
//      Calls TaskModule.getService() and PaymentModule.getService() — both
//      already initialized in steps 1 and 2 above.
//
//   Step 4 — SessionModule.getRouter()
//      Calls CaseModule.getService() for the shared CaseService. Safe because
//      CaseModule uses lazy init regardless.
//
// MOUNT ORDER (Express route matching — distinct from initialization order):
//
//   /api/v1/tasks    → TaskModule router
//   /api/v1/cases    → CaseModule router  (nested task + payment routes live here)
//   /api/v1/sessions → SessionModule router
//   /api/v1/payments → PaymentModule router (top-level payment CRUD)
//
// DO NOT reorder without updating this comment and Project Memory §4.29.

// Step 1: Initialize PaymentModule FIRST
const paymentRouter = PaymentModule.getRouter();

// Step 2: Initialize TaskModule
const taskRouter = TaskModule.getRouter();

// Step 3: Initialize CaseModule (uses TaskModule + PaymentModule singletons)
const caseRouter = CaseModule.getRouter();

// Step 4: Initialize SessionModule
const sessionRouter = SessionModule.getRouter();

// Step 5: Initialize PaymobModule — NEW Sprint 8
const paymobRouter = PaymobModule.getRouter();

// Step 6: Initialize WebhookModule — NEW Sprint 8
const webhookRouter = WebhookModule.getRouter();

// Mount in Express route-matching order
app.use("/api/v1/tasks", taskRouter);
app.use("/api/v1/cases", caseRouter);
app.use("/api/v1/sessions", sessionRouter);
app.use("/api/v1/payments", paymentRouter);
app.use("/api/v1/payments", paymobRouter);
app.use("/api/v1/webhooks", webhookRouter);

// ── Lookup routes (no strict ordering needed — no cross-module deps) ──────────
app.use("/api/v1", LookupModule.getRouter());
app.use("/api/v1/dashboard", DashboardModule.getRouter());

// ── 404 handler ───────────────────────────────────────────────────────────────
app.use((req, _res, next) => {
  next(
    new AppError(`Route ${req.originalUrl} not found.`, HTTPSTATUS.NOT_FOUND),
  );
});

// ── Centralized error handler — MUST be the last middleware ───────────────────
app.use(errorHandler);

export default app;
