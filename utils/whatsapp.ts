/**
 * whatsapp.ts
 *
 * Stateless WhatsApp Cloud API (Meta) notification utility.
 *
 * Architecture rules applied here:
 *   §4.60 — All send functions are fire-and-forget. Errors are console.error-logged,
 *            never thrown. A notification failure must never cause an HTTP request
 *            to fail or a DB transaction to abort.
 *   §4.67 — This utility has zero Mongoose imports. It does not check tenant flags.
 *            Caller is responsible for the whatsappEnabled gate check before calling.
 *   §4.54 — Locked to Meta WhatsApp Cloud API (not Twilio). Single change point if
 *            provider changes in future.
 *
 * Template names (must match Meta-approved template names exactly):
 *   session_reminder_24h
 *   payment_received_confirmation
 *   task_assigned_alert
 */

import { env } from "@/config/env.js";
import { format } from "date-fns";
import { toZonedTime } from "date-fns-tz";

// ── Constants ─────────────────────────────────────────────────────────────────

const CAIRO_TZ = "Africa/Cairo";

// ── Phone normalisation ───────────────────────────────────────────────────────

/**
 * Normalises Egyptian mobile numbers to E.164 format (+201XXXXXXXXX).
 * Handles the three common formats stored in the DB:
 *   01012345678  → +201012345678
 *   201012345678 → +201012345678
 *   +201012345678 → +201012345678 (already correct)
 *
 * TD-43: If multi-country support is needed, extract this to src/utils/phone.ts.
 */
function normalizeEgyptianPhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.startsWith("0")) return `+2${digits}`; // 01X → +201X
  if (digits.startsWith("20")) return `+${digits}`; // 201X → +201X
  if (digits.startsWith("2")) return `+${digits}`; // 2X → +2X (edge case)
  return `+${digits}`;
}

// ── Graph API base URL ────────────────────────────────────────────────────────

function getApiUrl(): string {
  return `https://graph.facebook.com/${env.WHATSAPP_API_VERSION}/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`;
}

// ── Low-level send ────────────────────────────────────────────────────────────

/**
 * Sends a WhatsApp template message via the Meta Graph API.
 *
 * @param to           - Recipient phone in E.164 format (+201XXXXXXXXX)
 * @param templateName - Exact Meta-approved template name (snake_case)
 * @param languageCode - Template language ('ar' for all LMS templates)
 * @param components   - Template variable components array
 *
 * Throws on non-2xx response or network failure — the caller's catch handles this.
 * Never called directly by service code; always through the typed notify* wrappers.
 */
async function sendWhatsAppMessage(
  to: string,
  templateName: string,
  languageCode: string,
  components: object[],
): Promise<void> {
  const url = getApiUrl();

  const body = {
    messaging_product: "whatsapp",
    to,
    type: "template",
    template: {
      name: templateName,
      language: { code: languageCode },
      components,
    },
  };

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${env.WHATSAPP_API_TOKEN}`,
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const errorBody = await response.text().catch(() => "(unreadable)");
    throw new Error(
      `WhatsApp API returned ${response.status} for template "${templateName}" → to="${to}": ${errorBody}`,
    );
  }
}

// ── Payload types ─────────────────────────────────────────────────────────────

export interface SessionReminderPayload {
  lawyerPhone: string;
  lawyerName: string;
  courtNameAr: string;
  caseFileNumber: string;
  hearingDate: Date;
}

export interface PaymentReceivedPayload {
  clientPhone: string;
  clientName: string;
  amount: number;
  caseFileNumber: string;
  invoiceNumber: string;
}

export interface TaskAssignedPayload {
  assigneePhone: string;
  assigneeName: string;
  taskTitle: string;
  dueDate: Date | null;
}

// ── Typed notification functions ──────────────────────────────────────────────

/**
 * notifySessionReminder — template: session_reminder_24h
 *
 * Variables:
 *   {{1}} lawyer name
 *   {{2}} court name (Arabic)
 *   {{3}} case internal file number
 *   {{4}} hearing date  DD/MM/YYYY (Cairo timezone)
 *   {{5}} hearing time  HH:mm      (Cairo timezone)
 *
 * Fire-and-forget: errors are logged but never thrown.
 */
export async function notifySessionReminder(
  payload: SessionReminderPayload,
): Promise<void> {
  try {
    const hearingCairo = toZonedTime(payload.hearingDate, CAIRO_TZ);
    const dateStr = format(hearingCairo, "dd/MM/yyyy");
    const timeStr = format(hearingCairo, "HH:mm");
    const to = normalizeEgyptianPhone(payload.lawyerPhone);

    const components = [
      {
        type: "body",
        parameters: [
          { type: "text", text: payload.lawyerName },
          { type: "text", text: payload.courtNameAr },
          { type: "text", text: payload.caseFileNumber },
          { type: "text", text: dateStr },
          { type: "text", text: timeStr },
        ],
      },
    ];

    await sendWhatsAppMessage(to, "session_reminder_24h", "ar", components);
  } catch (err) {
    console.error("[WhatsApp] session_reminder_24h failed:", err);
  }
}

/**
 * notifyPaymentReceived — template: payment_received_confirmation
 *
 * Variables:
 *   {{1}} client name
 *   {{2}} amount (formatted as "1,500.00 جنيه")
 *   {{3}} case internal file number
 *   {{4}} invoice number
 *
 * Fire-and-forget: errors are logged but never thrown.
 */
export async function notifyPaymentReceived(
  payload: PaymentReceivedPayload,
): Promise<void> {
  try {
    const to = normalizeEgyptianPhone(payload.clientPhone);
    const amountStr = `${payload.amount.toLocaleString("ar-EG", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })} جنيه`;

    const components = [
      {
        type: "body",
        parameters: [
          { type: "text", text: payload.clientName },
          { type: "text", text: amountStr },
          { type: "text", text: payload.caseFileNumber },
          { type: "text", text: payload.invoiceNumber },
        ],
      },
    ];

    await sendWhatsAppMessage(
      to,
      "payment_received_confirmation",
      "ar",
      components,
    );
  } catch (err) {
    console.error("[WhatsApp] payment_received_confirmation failed:", err);
  }
}

/**
 * notifyTaskAssigned — template: task_assigned_alert
 *
 * Variables:
 *   {{1}} assignee name
 *   {{2}} task title
 *   {{3}} due date DD/MM/YYYY, or "غير محدد" when null
 *
 * Fire-and-forget: errors are logged but never thrown.
 */
export async function notifyTaskAssigned(
  payload: TaskAssignedPayload,
): Promise<void> {
  try {
    const to = normalizeEgyptianPhone(payload.assigneePhone);
    const dueStr = payload.dueDate
      ? format(toZonedTime(payload.dueDate, CAIRO_TZ), "dd/MM/yyyy")
      : "غير محدد";

    const components = [
      {
        type: "body",
        parameters: [
          { type: "text", text: payload.assigneeName },
          { type: "text", text: payload.taskTitle },
          { type: "text", text: dueStr },
        ],
      },
    ];

    await sendWhatsAppMessage(to, "task_assigned_alert", "ar", components);
  } catch (err) {
    console.error("[WhatsApp] task_assigned_alert failed:", err);
  }
}
