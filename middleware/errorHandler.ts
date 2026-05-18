import type { Request, Response, NextFunction } from "express";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { ZodError } from "zod";
import { AppError } from "@/utils/AppError.js";
import { env } from "@/config/env.js";
import type { ErrorCode } from "@/enums/error-code.js";
import { HTTPSTATUS } from "@/config/http.js";

const { JsonWebTokenError, TokenExpiredError } = jwt;

// ─── Response shape ───────────────────────────────────────────────────────────

interface ErrorResponse {
  status: string;
  message: string;
  errorCode: ErrorCode | undefined;
  errors?: unknown;
  stack?: string;
}

// ─── Error transformers ───────────────────────────────────────────────────────

const handleCastError = (err: mongoose.Error.CastError): AppError =>
  new AppError(`Invalid ${err.path}: ${err.value}`, HTTPSTATUS.BAD_REQUEST);

const handleValidationError = (
  err: mongoose.Error.ValidationError,
): AppError => {
  const messages = Object.values(err.errors)
    .map((e) => e.message)
    .join(". ");
  return new AppError(`Validation failed: ${messages}`, HTTPSTATUS.BAD_REQUEST);
};

/**
 * MongoDB duplicate key error (code 11000).
 * `err` is untyped here because it comes from the MongoDB driver, not Mongoose.
 * We guard against noUncheckedIndexedAccess by checking the entry exists.
 */
const handleDuplicateKeyError = (err: {
  keyValue: Record<string, unknown>;
}): AppError => {
  const entries = Object.entries(err.keyValue);
  const first = entries[0];

  if (!first) {
    return new AppError(
      "Duplicate value error. Please use a different value.",
      HTTPSTATUS.CONFLICT,
    );
  }

  const [field, value] = first;
  return new AppError(
    `The value "${String(value)}" for field "${field}" already exists. Please use a different value.`,
    HTTPSTATUS.CONFLICT,
  );
};

const handleJWTError = (): AppError =>
  new AppError("Invalid token. Please log in again.", HTTPSTATUS.UNAUTHORIZED);

const handleJWTExpiredError = (): AppError =>
  new AppError(
    "Your session has expired. Please log in again.",
    HTTPSTATUS.UNAUTHORIZED,
  );

/**
 * Zod v4 — uses `.issues` (canonical) instead of the v3 `.errors` alias.
 * Attaches field-level detail to the AppError so the client gets structured feedback.
 */
const handleZodError = (err: ZodError): AppError => {
  const appErr = new AppError(
    "Validation failed. Please check your input.",
    HTTPSTATUS.UNPROCESSABLE_ENTITY,
  );

  appErr.validationErrors = err.issues.map((issue) => ({
    field: issue.path.join("."),
    message: issue.message,
  }));

  return appErr;
};

// ─── Main handler ─────────────────────────────────────────────────────────────

/**
 * Express requires the 4-argument signature to recognise this as an error
 * handler. `rawErr` is `unknown` — we cast once and use throughout.
 */
export const errorHandler = (
  rawErr: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void => {
  // Cast to any once — error objects from Mongoose/JWT/Zod have dynamic shapes
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let err = rawErr as any;

  // ── Transform known error types into AppError ──────────────────────────────
  if (err instanceof mongoose.Error.CastError) {
    err = handleCastError(err);
  } else if (err instanceof mongoose.Error.ValidationError) {
    err = handleValidationError(err);
  } else if (err?.code === 11000) {
    err = handleDuplicateKeyError(err as { keyValue: Record<string, unknown> });
  } else if (err instanceof TokenExpiredError) {
    // Must check TokenExpiredError before JsonWebTokenError — it's a subclass
    err = handleJWTExpiredError();
  } else if (err instanceof JsonWebTokenError) {
    err = handleJWTError();
  } else if (err instanceof ZodError) {
    err = handleZodError(err);
  }

  // ── Build response ─────────────────────────────────────────────────────────
  const statusCode: number =
    (err as AppError).statusCode ?? HTTPSTATUS.INTERNAL_SERVER_ERROR;
  const status: string = (err as AppError).status ?? "error";

  const isOperational = (err as AppError).isOperational === true;

  const errorCode = (err as AppError).errorCode;

  const response: ErrorResponse = {
    status,
    message: isOperational
      ? String(err.message)
      : "Something went wrong. Please try again later.",
    errorCode,
  };

  // Attach field-level validation errors if present
  if ((err as AppError).validationErrors) {
    response.errors = (err as AppError).validationErrors;
  }

  // In development, expose the full error and stack trace for debugging
  if (env.NODE_ENV === "development") {
    response.stack = err.stack;
    if (!response.errors) {
      response.errors = rawErr;
    }
  }

  res.status(statusCode).json(response);
};
