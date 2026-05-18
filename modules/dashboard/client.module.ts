import { Router } from "express";
import { protect } from "@/middleware/protect.js";
import { checkSubscription } from "@/middleware/checkSubscription.js";
import { Client } from "@/models/client.model.js";
import { Case } from "@/models/case.model.js";
import { DashboardService } from "./dashboard.service.js";
import { Session } from "@/models/session.model.js";
import { Task } from "@/models/task.model.js";
import { Payment } from "@/models/payment.model.js";
import { DashboardController } from "./dashboard.controller.js";
import { DashboardRoutes } from "./dashboard.routes.js";

export class DashboardModule {
  static getRouter(): Router {
    // Layer 1 — data access (Mongoose models, injected as Model<T>)
    const dashboardService = new DashboardService(
      Case,
      Session,
      Task,
      Payment,
      Client,
    );

    // Layer 2 — business logic controller receives the service and PoaService for nested route
    const dashboardController = new DashboardController(dashboardService);

    // Layer 3 — router receives the controller and returns a configured Router
    const clientRouter = DashboardRoutes.create(dashboardController);

    // Wrap with auth and subscription guards — any authenticated user with an active subscription can access client routes
    const guardedRouter = Router();
    guardedRouter.use(protect, checkSubscription);
    guardedRouter.use("/", clientRouter);

    return guardedRouter;
  }
}
