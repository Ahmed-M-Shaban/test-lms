// Storage abstraction layer — Sprint 3
// Import from here, never from individual provider files.
export type {
  IStorageProvider,
  UploadResult,
} from "@/interfaces/storage-provider.interface.js";
export { getProvider, getActiveProvider } from "./storage.factory.js";
