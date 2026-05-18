import dotenv from "dotenv";
dotenv.config();

/**
 * Reads a required env var. If it's missing, the process crashes immediately
 * at boot rather than failing silently at runtime inside a request.
 */
const required = (key: string): string => {
  const value = process.env[key];
  if (!value) {
    throw new Error(`FATAL: Missing required environment variable: ${key}`);
  }
  return value;
};

const optional = (key: string, fallback: string): string =>
  process.env[key] ?? fallback;

export const env = {
  NODE_ENV: optional("NODE_ENV", "development"),
  PORT: parseInt(optional("PORT", "8000"), 10),

  MONGODB_URI: required("MONGODB_URI"),

  JWT_ACCESS_SECRET: required("JWT_ACCESS_SECRET"),
  JWT_REFRESH_SECRET: required("JWT_REFRESH_SECRET"),
  JWT_ACCESS_EXPIRES_IN: optional("JWT_ACCESS_EXPIRES_IN", "15m"),
  JWT_REFRESH_EXPIRES_IN: optional("JWT_REFRESH_EXPIRES_IN", "7d"),

  COOKIE_SECRET: required("COOKIE_SECRET"),
  CLIENT_URL: required("CLIENT_URL"),

  RESEND_API_KEY: required("RESEND_API_KEY"),
  FROM_EMAIL: optional("FROM_EMAIL", "noreply@lms-egypt.com"),
  FROM_NAME: optional("FROM_NAME", "LMS Egypt"),

  NODE_MAILER_HOST: required("NODE_MAILER_HOST"),
  NODE_MAILER_PORT: required("NODE_MAILER_PORT"),
  NODE_MAILER_USER: required("NODE_MAILER_USER"),
  NODE_MAILER_PASS: required("NODE_MAILER_PASS"),

  // 32-character key for AES-256 encryption of TOTP secrets
  TOTP_ENCRYPTION_KEY: required("TOTP_ENCRYPTION_KEY"),

  CLOUDINARY_CLOUD_NAME: required("CLOUDINARY_CLOUD_NAME"),
  CLOUDINARY_API_KEY: required("CLOUDINARY_API_KEY"),
  CLOUDINARY_API_SECRET: required("CLOUDINARY_API_SECRET"),

  SUPER_ADMIN_EMAIL: required("SUPER_ADMIN_EMAIL"),
  SUPER_ADMIN_PASSWORD: required("SUPER_ADMIN_PASSWORD"),

  // ── Storage abstraction ─────────────────────────────────────────────────
  // Active provider for new uploads. Switch to 'spaces' when migrating.
  // Valid values: 'cloudinary' | 'spaces'   Default: 'cloudinary'
  STORAGE_PROVIDER: optional("STORAGE_PROVIDER", "cloudinary"),
  // Signed URL expiry in seconds. Default: 900 (15 minutes).
  // Legal documents — 15 min is appropriate for a document viewer session.
  // Increase to 3600 (1 hour) if lawyers report frequent "link expired" errors.
  STORAGE_SIGNED_URL_EXPIRY_SECONDS: parseInt(
    optional("STORAGE_SIGNED_URL_EXPIRY_SECONDS", "900"),
    10,
  ),
  // ── DigitalOcean Spaces ──────────────────────────────────────────────────
  // Leave these empty while STORAGE_PROVIDER=cloudinary.
  // Fill them in before switching to STORAGE_PROVIDER=spaces.
  DO_SPACES_KEY: optional("DO_SPACES_KEY", ""),
  DO_SPACES_SECRET: optional("DO_SPACES_SECRET", ""),
  DO_SPACES_REGION: optional("DO_SPACES_REGION", "fra1"),
  DO_SPACES_BUCKET: optional("DO_SPACES_BUCKET", "lms-egypt-docs"),

  // ── Paymob ────────────────────────────────────────────────────────────────
  // Merchant API credentials from the Paymob dashboard.
  // All three are required unconditionally — the server must have credentials
  // available even when a specific tenant has paymobEnabled: false.
  PAYMOB_API_KEY: required("PAYMOB_API_KEY"),
  PAYMOB_INTEGRATION_ID: required("PAYMOB_INTEGRATION_ID"),
  PAYMOB_HMAC_SECRET: required("PAYMOB_HMAC_SECRET"),
  // Base URL is locked — never make this configurable per-tenant
  PAYMOB_BASE_URL: optional("PAYMOB_BASE_URL", "https://accept.paymob.com/api"),

  // ── WhatsApp Cloud API (Meta) ─────────────────────────────────────────────
  // Permanent system user token from Meta Business Suite.
  WHATSAPP_API_TOKEN: required("WHATSAPP_API_TOKEN"),
  WHATSAPP_PHONE_NUMBER_ID: required("WHATSAPP_PHONE_NUMBER_ID"),
  // Pin the Graph API version — do not use 'latest'. Validate before Sprint 12.
  // TD-46: verify v19.0 is still supported before production deployment.
  WHATSAPP_API_VERSION: optional("WHATSAPP_API_VERSION", "v19.0"),
} as const;
