import crypto from "crypto";
import CryptoJS from "crypto-js";
import { env } from "@/config/env.js";

/**
 * SHA-256 hash a raw token before storing in the database.
 * Used for: refresh tokens, email verification tokens, password reset tokens,
 * invite tokens. We never store raw tokens — only their hashes.
 */
export const hashToken = (token: string): string =>
  crypto.createHash("sha256").update(token).digest("hex");

/**
 * Generate a cryptographically secure random token (64 hex characters = 256 bits).
 * Used for: email verification, password reset, invite links.
 */
export const generateRawToken = (): string =>
  crypto.randomBytes(32).toString("hex");

/**
 * AES-256 encrypt a TOTP secret before storing it in the database.
 * The TOTP secret itself is sensitive — if the DB is leaked, encrypted secrets
 * cannot be used to generate valid TOTP codes without the encryption key.
 *
 * Key comes from `TOTP_ENCRYPTION_KEY` env var (must be exactly 32 characters).
 */
export const encryptSecret = (plainText: string): string =>
  CryptoJS.AES.encrypt(plainText, env.TOTP_ENCRYPTION_KEY).toString();

/**
 * Decrypt a stored AES-256 encrypted TOTP secret back to plaintext.
 * Called only at 2FA verification time, never stored or logged.
 */
export const decryptSecret = (cipherText: string): string => {
  const bytes = CryptoJS.AES.decrypt(cipherText, env.TOTP_ENCRYPTION_KEY);
  return bytes.toString(CryptoJS.enc.Utf8);
};
