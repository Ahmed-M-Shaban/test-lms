import type { HttpStatusCode } from "@/config/http.js";
import type { ErrorCode } from "@/enums/error-code.js";

/**
 * AppError — the single error type thrown throughout the entire service layer.
 *
 * `isOperational: true` tells the centralized error handler that this is an
 * expected, user-facing error (bad input, not found, unauthorized) rather than
 * a programmer bug. Only operational errors have their message exposed to the
 * client in production.
 *
 * `validationErrors` is populated by the Zod error transformer in errorHandler
 * when a schema validation fails, giving the client field-level detail.
 */
export class AppError extends Error {
  public readonly statusCode: HttpStatusCode;
  public readonly status: "fail" | "error";
  public readonly isOperational: boolean;
  public readonly errorCode: ErrorCode | undefined;

  // Populated when this error represents a Zod validation failure (HTTP 422)
  public validationErrors?: Array<{ field: string; message: string }>;

  constructor(
    message: string,
    statusCode: HttpStatusCode,
    errorCode?: ErrorCode,
  ) {
    super(message);
    this.statusCode = statusCode;
    this.status = statusCode >= 400 && statusCode < 500 ? "fail" : "error";
    this.isOperational = true;
    this.errorCode = errorCode;

    // Keeps the stack trace clean — points to the throw site, not this constructor
    Error.captureStackTrace(this, this.constructor);
  }
}
