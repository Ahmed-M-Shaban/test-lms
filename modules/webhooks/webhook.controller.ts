/**
 * webhook.controller.ts
 *
 * Handles inbound Paymob transaction callbacks.
 *
 * Architecture rules applied here:
 *   §4.56 — HMAC verification is the FIRST operation before any DB access.
 *            Uses SHA-512 with crypto.timingSafeEqual (no timing attacks).
 *   §4.64 — This route is PUBLIC (no protect/checkSubscription middleware).
 *            Security is provided exclusively by HMAC signature verification.
 *   §9    — Always responds 200 OK, even on error. Non-2xx causes Paymob to
 *            retry, which can amplify attacks or flood the endpoint.
 */

import crypto from "crypto";
import type { Request, Response } from "express";
import type { PaymentService } from "@/modules/payment/payment.service.js";
import { PaymobStatus } from "@/enums/paymob-status.enum.js";
import { env } from "@/config/env.js";

// ── HMAC field order (must match Paymob's documented concatenation exactly) ──

const PAYMOB_HMAC_FIELDS = [
  "amount_cents",
  "created_at",
  "currency",
  "error_occured",
  "has_parent_transaction",
  "id",
  "integration_id",
  "is_3d_secure",
  "is_auth",
  "is_capture",
  "is_refunded",
  "is_standalone_payment",
  "is_voided",
  "pending",
  "success",
] as const;

// ── HMAC verification ─────────────────────────────────────────────────────────

/**
 * Verifies the Paymob HMAC signature.
 *
 * Paymob passes ?hmac=<hex> as a query param.
 * The HMAC is SHA-512 over specific obj fields concatenated in a fixed order,
 * with nested fields (order.id, source_data.*) handled separately.
 *
 * @param body          - Parsed JSON request body
 * @param receivedHmac  - The hmac query parameter value
 * @returns true if signature is valid, false otherwise
 */
function verifyPaymobHmac(
  body: Record<string, unknown>,
  receivedHmac: string,
): boolean {
  try {
    const obj = (body as any).obj ?? {};
    const order = (obj.order ?? {}) as Record<string, unknown>;
    const source = (obj.source_data ?? {}) as Record<string, unknown>;

    // Build the concatenated string in the exact Paymob-specified order
    const parts: string[] = PAYMOB_HMAC_FIELDS.map((field) =>
      String(obj[field] ?? ""),
    );

    // Insert nested fields at their documented positions
    // order.id goes after is_voided (index 12), before pending (index 13)
    parts.splice(13, 0, String(order["id"] ?? ""));

    // source_data fields go after success — appended at end
    parts.push(
      String(source["pan"] ?? ""),
      String(source["sub_type"] ?? ""),
      String(source["type"] ?? ""),
    );

    // Also insert owner before pending per Paymob docs
    parts.splice(14, 0, String(obj["owner"] ?? ""));

    const concat = parts.join("");
    const computed = crypto
      .createHmac("sha512", env.PAYMOB_HMAC_SECRET)
      .update(concat)
      .digest("hex");

    // Use timing-safe comparison to prevent timing attacks
    if (computed.length !== receivedHmac.length) return false;
    return crypto.timingSafeEqual(
      Buffer.from(computed, "hex"),
      Buffer.from(receivedHmac, "hex"),
    );
  } catch {
    return false;
  }
}

// ── Paymob status resolver ────────────────────────────────────────────────────

/**
 * Maps Paymob's boolean transaction flags to our PaymobStatus enum.
 * Priority order matters: success is checked first.
 */
function resolvePaymobStatus(obj: Record<string, unknown>): PaymobStatus {
  if (obj["success"] === true) return PaymobStatus.Success;
  if (obj["is_voided"] === true) return PaymobStatus.Voided;
  if (obj["is_refunded"] === true) return PaymobStatus.Refunded;
  if (obj["pending"] === true) return PaymobStatus.Pending;
  return PaymobStatus.Failed;
}

// ── Controller ────────────────────────────────────────────────────────────────

export class WebhookController {
  constructor(private readonly paymentService: PaymentService) {}

  /**
   * POST /api/v1/webhooks/paymob
   *
   * Always responds 200 OK — even on HMAC failure or processing error.
   * A non-2xx response causes Paymob to retry, potentially flooding the endpoint.
   * All error details are logged for operational monitoring.
   */
  handlePaymob = async (req: Request, res: Response): Promise<void> => {
    try {
      // Step 1: Extract HMAC from query string
      const receivedHmac = req.query["hmac"] as string | undefined;

      if (!receivedHmac) {
        console.warn(
          "[Webhook][Paymob] Request missing ?hmac query param — ignoring.",
        );
        res.status(200).json({ received: true });
        return;
      }

      // Step 2: Verify HMAC — MUST happen before any DB access
      const isValid = verifyPaymobHmac(req.body, receivedHmac);

      if (!isValid) {
        console.warn(
          "[Webhook][Paymob] HMAC verification failed — ignoring request.",
        );
        res.status(200).json({ received: true });
        return;
      }

      // Step 3: Extract transaction identifiers
      const obj = (req.body as any).obj ?? {};
      const order = (obj.order ?? {}) as Record<string, unknown>;
      const paymobOrderId = String(order["id"] ?? "");
      const paymobTransactionId = String(obj["id"] ?? "");

      if (!paymobOrderId || !paymobTransactionId) {
        console.warn(
          "[Webhook][Paymob] Missing order.id or transaction id in body — ignoring.",
        );
        res.status(200).json({ received: true });
        return;
      }

      // Step 4: Resolve status
      const status = resolvePaymobStatus(obj);

      // Step 5: Apply to Payment record (internal method — no public route wraps this)
      await this.paymentService.applyPaymobWebhook(
        paymobOrderId,
        status,
        paymobTransactionId,
      );

      res.status(200).json({ received: true });
    } catch (err) {
      // Always 200 — log the error for monitoring (TD-42)
      console.error("[Webhook][Paymob] Processing error:", err);
      res.status(200).json({ received: true });
    }
  };
}
