import { connectDB } from "./config/db.js";
import { env } from "./config/env.js";
import app from "./app.js";
import { startSessionReminderJob } from "./jobs/sessionReminder.job.js";

const start = async (): Promise<void> => {
  await connectDB();

  // Register background jobs — must start after DB connection is confirmed (§4.62)
  startSessionReminderJob();

  app.listen(env.PORT, () => {
    console.log(
      `🚀 Server running in ${env.NODE_ENV} mode on port ${env.PORT}`,
    );
  });
};

start();
