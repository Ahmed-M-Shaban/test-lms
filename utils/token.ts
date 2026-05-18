import jwt from "jsonwebtoken";
import { env } from "@/config/env.js";

// ─── Payload types ────────────────────────────────────────────────────────────

export interface AccessTokenPayload {
  sub: string; // user._id or superAdmin._id
  tenantId: string | null;
  role: string;
}

export interface RefreshTokenPayload {
  sub: string; // user._id or superAdmin._id
}

// ─── Options ─────────────────────────────────────────────────────────────────────

const accessTokenSignOptions = (
  audience: string & jwt.SignOptions["audience"],
): jwt.SignOptions => ({
  expiresIn: env.JWT_ACCESS_EXPIRES_IN as string & jwt.SignOptions["expiresIn"],
  audience,
});

const refreshTokenSignOptions = (
  audience: string & jwt.SignOptions["audience"],
): jwt.SignOptions => ({
  expiresIn: env.JWT_REFRESH_EXPIRES_IN as string &
    jwt.SignOptions["expiresIn"],
  audience,
});

// ─── Sign ─────────────────────────────────────────────────────────────────────

export const signAccessToken = (
  payload: AccessTokenPayload,
  audience: string & jwt.SignOptions["audience"],
): string =>
  jwt.sign(payload, env.JWT_ACCESS_SECRET, accessTokenSignOptions(audience));

export const signRefreshToken = (
  payload: RefreshTokenPayload,
  audience: string & jwt.SignOptions["audience"],
): string =>
  jwt.sign(payload, env.JWT_REFRESH_SECRET, refreshTokenSignOptions(audience));

// ─── Verify ───────────────────────────────────────────────────────────────────

/**
 * Throws JsonWebTokenError or TokenExpiredError on failure.
 * Both are caught and transformed by the centralized errorHandler.
 */
export const verifyAccessToken = (token: string): AccessTokenPayload =>
  jwt.verify(token, env.JWT_ACCESS_SECRET) as AccessTokenPayload;

export const verifyRefreshToken = (token: string): RefreshTokenPayload =>
  jwt.verify(token, env.JWT_REFRESH_SECRET) as RefreshTokenPayload;
