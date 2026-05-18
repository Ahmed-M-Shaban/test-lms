import mongoose, { type ConnectOptions } from "mongoose";
import { env } from "./env.js";

const MAX_RETRIES = 5;
const RETRY_DELAY_MS = 3000;

let retries = 0;

const connectOptions: ConnectOptions = {
  serverSelectionTimeoutMS: 10000,
  socketTimeoutMS: 45000,
};

export const connectDB = async (): Promise<void> => {
  while (retries < MAX_RETRIES) {
    try {
      const conn = await mongoose.connect(env.MONGODB_URI, connectOptions);

      console.log(`✅ MongoDB connected: ${conn.connection.host}`);

      mongoose.connection.on("error", (err) => {
        console.error(
          `❌ MongoDB connection error: ${err.name} | ${err.message}`,
        );
      });

      mongoose.connection.on("disconnected", () => {
        console.warn("⚠️   MongoDB disconnected. Attempting reconnect…");
      });

      return;
    } catch (error) {
      retries++;
      console.error(
        `❌ MongoDB connection failed (attempt ${retries}/${MAX_RETRIES}):`,
        (error as Error).message,
      );

      if (retries >= MAX_RETRIES) {
        console.error("💀  Max retries reached. Exiting process.");
        process.exit(1);
      }
      await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
    }
  }
};

export async function disconnectDB() {
  await mongoose.connection.close();
  console.log("🔌  MongoDB disconnected gracefully.");
}
