/**
 * paymob.service.ts
 *
 * Encapsulates all Paymob API communication.
 * No Paymob SDK exists — all calls use native fetch (Node 20 LTS).
 *
 * Architecture rules applied here:
 *   §4.55 — Two-step flow: Payment document is created first (Sprint 7 POST /payments),
 *            then checkout is initiated here. No atomic coupling between the two.
 *   §4.58 — Auth tokens are acquired fresh per call. No in-process caching in Sprint 8.
 *            TD-40: add caching in Sprint 12 if latency becomes a concern.
 *   §4.61 — Tenant paymobEnabled gate checked here in initiateCheckout().
 *   §4.66 — paymobOrderId is written via plain save (no transaction) after Paymob
 *            returns an order ID. Re-initiation overwrites the previous orderId.
 */

import type { Model } from "mongoose";
import type { IPayment } from "@/models/payment.model.js";
import type { ICase } from "@/models/case.model.js";
import type { IClient } from "@/models/client.model.js";
import type { ITenant } from "@/models/Tenant.model.js";
import { Tenant } from "@/models/Tenant.model.js";
import { Case } from "@/models/case.model.js";
import { Client } from "@/models/client.model.js";
import { AppError } from "@/utils/AppError.js";
import { HTTPSTATUS } from "@/config/http.js";
import { ErrorCode } from "@/enums/error-code.js";
import { PaymentMethod } from "@/enums/payment-method.enum.js";
import { CaseStatus } from "@/enums/case-status.enum.js";
import { env } from "@/config/env.js";

// ── Types ─────────────────────────────────────────────────────────────────────

export interface InitiateCheckoutResult {
  paymentKey: string;
  iframeUrl: string;
}

// ── Service ───────────────────────────────────────────────────────────────────

export class PaymobService {
  constructor(private readonly paymentModel: Model<IPayment>) {}

  // ── Private: Paymob API calls ─────────────────────────────────────────────

  /**
   * Step 1 — Acquire a short-lived Paymob auth token.
   * Tokens expire in ~1 hour. Acquired fresh per checkout (TD-40: cache in Sprint 12).
   */
  private async getAuthToken(): Promise<string> {
    const response = await fetch(`${env.PAYMOB_BASE_URL}/auth/tokens`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ api_key: env.PAYMOB_API_KEY }),
    });

    if (!response.ok) {
      const text = await response.text().catch(() => "(unreadable)");
      throw new AppError(
        `Paymob auth failed (${response.status}): ${text}`,
        HTTPSTATUS.BAD_GATEWAY,
        ErrorCode.PAYMOB_INITIATE_FAILED,
      );
    }

    const data = (await response.json()) as { token?: string };
    if (!data.token) {
      throw new AppError(
        "Paymob auth response missing token field.",
        HTTPSTATUS.BAD_GATEWAY,
        ErrorCode.PAYMOB_INITIATE_FAILED,
      );
    }

    return data.token;
  }

  /**
   * Step 2 — Create a Paymob order.
   * Uses payment.invoiceNumber as merchant_order_id for idempotency (TD-45).
   * Amount is converted to piastres (integer cents): EGP × 100.
   */
  private async createOrder(
    authToken: string,
    payment: IPayment,
    caseDoc: ICase,
  ): Promise<string> {
    const amountCents = Math.round(payment.amount * 100);

    const body = {
      auth_token: authToken,
      delivery_needed: false,
      amount_cents: amountCents,
      currency: payment.currency ?? "EGP",
      merchant_order_id: payment.invoiceNumber, // unique per tenant per year — idempotency key
      items: [
        {
          name: `Legal Fee - ${caseDoc.internalFileNumber}`,
          amount_cents: amountCents,
          description: payment.description,
          quantity: 1,
        },
      ],
    };

    const response = await fetch(`${env.PAYMOB_BASE_URL}/ecommerce/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const text = await response.text().catch(() => "(unreadable)");
      throw new AppError(
        `Paymob order creation failed (${response.status}): ${text}`,
        HTTPSTATUS.BAD_GATEWAY,
        ErrorCode.PAYMOB_INITIATE_FAILED,
      );
    }

    const data = (await response.json()) as { id?: number | string };
    if (!data.id) {
      throw new AppError(
        "Paymob order response missing id field.",
        HTTPSTATUS.BAD_GATEWAY,
        ErrorCode.PAYMOB_INITIATE_FAILED,
      );
    }

    return String(data.id);
  }

  /**
   * Step 3 — Acquire a payment key for the iframe.
   * billing_data fields are required by Paymob even when only partial data is available.
   * Placeholder "NA" is used for unknown address fields (Paymob requirement).
   */
  private async getPaymentKey(
    authToken: string,
    orderId: string,
    payment: IPayment,
    client: IClient,
  ): Promise<string> {
    const amountCents = Math.round(payment.amount * 100);

    // Split Arabic name for Paymob's first_name / last_name fields.
    // Paymob requires both fields; use a dot placeholder for last_name when unavailable.
    const nameParts = (client.fullNameAr ?? "").trim().split(" ");
    const firstName = nameParts[0] ?? client.fullNameAr ?? "NA";
    const lastName = nameParts.length > 1 ? nameParts.slice(1).join(" ") : ".";

    const body = {
      auth_token: authToken,
      amount_cents: amountCents,
      expiration: 3600,
      order_id: orderId,
      integration_id: Number(env.PAYMOB_INTEGRATION_ID),
      billing_data: {
        first_name: firstName,
        last_name: lastName,
        email: client.email || "NA",
        phone_number: client.phone || "NA",
        apartment: "NA",
        street: "NA",
        floor: "NA",
        building: "NA",
        city: "NA",
        country: "EG",
        state: "NA",
      },
      currency: payment.currency ?? "EGP",
      lock_order_when_paid: "false",
    };

    const response = await fetch(
      `${env.PAYMOB_BASE_URL}/acceptance/payment_keys`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
    );

    if (!response.ok) {
      const text = await response.text().catch(() => "(unreadable)");
      throw new AppError(
        `Paymob payment key request failed (${response.status}): ${text}`,
        HTTPSTATUS.BAD_GATEWAY,
        ErrorCode.PAYMOB_INITIATE_FAILED,
      );
    }

    const data = (await response.json()) as { token?: string };
    if (!data.token) {
      throw new AppError(
        "Paymob payment key response missing token field.",
        HTTPSTATUS.BAD_GATEWAY,
        ErrorCode.PAYMOB_INITIATE_FAILED,
      );
    }

    return data.token;
  }

  // ── Public: initiateCheckout ──────────────────────────────────────────────

  /**
   * Orchestrates the three Paymob API calls to produce a checkout iframe URL.
   *
   * Pre-conditions validated before any Paymob call:
   *   1. Tenant has paymobEnabled: true
   *   2. Payment exists and belongs to tenant
   *   3. Payment.paymentMethod === 'paymob'
   *   4. Parent case is not archived
   *
   * Post-condition:
   *   payment.paymobOrderId is written via plain save (no transaction).
   *   Re-initiation overwrites the previous orderId (see §4.66).
   *
   * @param paymentId - The Payment._id from the route param
   * @param tenantId  - From req.user.tenantId (JWT)
   */
  async initiateCheckout(
    paymentId: string,
    tenantId: string,
  ): Promise<InitiateCheckoutResult> {
    // ── Gate 1: Tenant paymobEnabled ────────────────────────────────────────

    const tenant = await Tenant.findById(tenantId)
      .select("settings isActive")
      .lean();

    if (!tenant || !tenant.isActive) {
      throw new AppError(
        "Tenant not found.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.TENANT_NOT_FOUND,
      );
    }

    if (!tenant.settings?.paymobEnabled) {
      throw new AppError(
        "بوابة الدفع عبر Paymob غير مفعّلة لهذا المكتب. يرجى التواصل مع الدعم.",
        HTTPSTATUS.FORBIDDEN,
        ErrorCode.PAYMOB_NOT_ENABLED,
      );
    }

    // ── Load Payment (findOne — bypasses soft-delete hook intentionally) ─────
    // We want to surface a clear error even for soft-deleted payments to
    // avoid leaking tenant existence cross-tenant.

    const payment = await this.paymentModel.findOne({
      _id: paymentId,
      tenant: tenantId,
    });

    if (!payment || payment.isDeleted) {
      throw new AppError(
        "الدفعة غير موجودة.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.PAYMOB_PAYMENT_NOT_FOUND,
      );
    }

    // ── Gate 2: Payment method must be 'paymob' ─────────────────────────────

    if (payment.paymentMethod !== PaymentMethod.PAYMOB) {
      throw new AppError(
        `طريقة الدفع المحددة هي "${payment.paymentMethod}" وليست Paymob. ` +
          'لإتمام الدفع عبر Paymob، يجب أن تكون طريقة الدفع "paymob".',
        HTTPSTATUS.UNPROCESSABLE_ENTITY,
        ErrorCode.PAYMOB_WRONG_METHOD,
      );
    }

    // ── Load parent Case ────────────────────────────────────────────────────

    const caseDoc = await Case.findOne({
      _id: payment.case,
      tenant: tenantId,
    }).lean();

    if (!caseDoc || caseDoc.isDeleted) {
      throw new AppError(
        "القضية المرتبطة بالدفعة غير موجودة.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.CASE_NOT_FOUND,
      );
    }

    if (caseDoc.status === CaseStatus.ARCHIVED) {
      throw new AppError(
        "لا يمكن بدء عملية دفع لقضية مؤرشفة.",
        HTTPSTATUS.UNPROCESSABLE_ENTITY,
        ErrorCode.PAYMENT_CASE_ARCHIVED,
      );
    }

    // ── Load Client ─────────────────────────────────────────────────────────

    const client = await Client.findOne({
      _id: payment.client,
      tenant: tenantId,
    }).lean();

    if (!client || client.isDeleted) {
      throw new AppError(
        "العميل المرتبط بالدفعة غير موجود.",
        HTTPSTATUS.NOT_FOUND,
        ErrorCode.CLIENT_NOT_FOUND,
      );
    }

    // ── Paymob API — three sequential calls ─────────────────────────────────

    const authToken = await this.getAuthToken();
    const orderId = await this.createOrder(authToken, payment, caseDoc);
    const paymentKey = await this.getPaymentKey(
      authToken,
      orderId,
      payment,
      client,
    );

    // ── Persist orderId — plain save, no transaction (see §4.66) ────────────

    payment.paymobOrderId = orderId;
    await payment.save();

    // ── Build iframe URL ────────────────────────────────────────────────────

    const iframeUrl =
      `https://accept.paymob.com/api/acceptance/iframes/` +
      `${env.PAYMOB_INTEGRATION_ID}?payment_token=${paymentKey}`;

    return { paymentKey, iframeUrl };
  }
}
