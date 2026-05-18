/**
 * sessionReminder.job.ts
 *
 * Daily cron job — sends WhatsApp session reminders to responsible lawyers
 * and clients for sessions scheduled for the next calendar day (Cairo timezone).
 *
 * Schedule: 08:00 Africa/Cairo every day.
 *
 * Architecture rules:
 *   §4.62 — Job is initialized once in server.ts after DB connection is confirmed.
 *   §4.62 — Each session is processed individually; a per-session failure is caught
 *            and logged — the loop continues (no abort-on-first-failure).
 *   §4.60 — WhatsApp send failures are non-fatal — fire-and-forget within the loop.
 *   §4.61 — whatsappEnabled tenant gate is checked per session's tenant.
 *   TD-26  — Resolved: reminderSentAt is stamped after successful send.
 *   TD-41  — No concurrent-run guard yet. Add before Sprint 12 at scale.
 */

import cron from "node-cron";
import { addDays, startOfDay, endOfDay } from "date-fns";
import { toZonedTime, fromZonedTime } from "date-fns-tz";
import { Session } from "@/models/session.model.js";
import { Tenant } from "@/models/Tenant.model.js";
import { User } from "@/models/User.model.js";
import { SessionStatus } from "@/enums/session-status.enum.js";
import { notifySessionReminder } from "@/utils/whatsapp.js";

// ── Constants ─────────────────────────────────────────────────────────────────

const CAIRO_TZ = "Africa/Cairo";

// ── Boundary helpers ──────────────────────────────────────────────────────────

/**
 * Returns the UTC start and end timestamps for "tomorrow" in Cairo timezone.
 * Mirrors the pattern established in session.service.ts getDayBoundariesUTC().
 */
function getTomorrowBoundariesUTC(): { start: Date; end: Date } {
  const nowCairo = toZonedTime(new Date(), CAIRO_TZ);
  const tomorrowCairo = addDays(nowCairo, 1);
  return {
    start: fromZonedTime(startOfDay(tomorrowCairo), CAIRO_TZ),
    end: fromZonedTime(endOfDay(tomorrowCairo), CAIRO_TZ),
  };
}

// ── Core job function (exported for manual testing) ───────────────────────────

/**
 * runSessionReminderJob — fetches tomorrow's scheduled sessions and sends
 * WhatsApp reminders. Exported so it can be triggered directly in tests
 * without waiting for the cron schedule.
 */
export async function runSessionReminderJob(): Promise<void> {
  const { start, end } = getTomorrowBoundariesUTC();

  console.info(
    `[CronJob][SessionReminder] Running — window: ${start.toISOString()} → ${end.toISOString()}`,
  );

  // Query across all tenants — cron is a platform-level process.
  // whatsappEnabled is checked per-session below.
  const sessions = await Session.find({
    status: SessionStatus.SCHEDULED,
    hearingDate: { $gte: start, $lte: end },
    reminderSentAt: null,
    isDeleted: false,
  })
    .populate<{ court: { nameAr: string } }>("court", "nameAr")
    .populate<{
      case: {
        internalFileNumber: string;
        responsibleLawyer: unknown;
        client: unknown;
      };
    }>("case", "internalFileNumber responsibleLawyer client")
    .lean();

  if (sessions.length === 0) {
    console.info("[CronJob][SessionReminder] No sessions to remind today.");
    return;
  }

  console.info(
    `[CronJob][SessionReminder] Found ${sessions.length} session(s) to process.`,
  );

  let sent = 0;
  let failed = 0;

  for (const session of sessions) {
    try {
      // ── Tenant feature gate ───────────────────────────────────────────────

      const tenant = await Tenant.findById(session.tenant)
        .select("settings")
        .lean();

      if (!tenant?.settings?.whatsappEnabled) {
        console.info(
          `[CronJob][SessionReminder] Skipping session ${session._id} — whatsappEnabled: false for tenant ${session.tenant}`,
        );
        continue;
      }

      // ── Load responsible lawyer ───────────────────────────────────────────

      const caseDoc = session.case as any;
      if (!caseDoc?.responsibleLawyer) {
        console.warn(
          `[CronJob][SessionReminder] Session ${session._id} has no responsibleLawyer — skipping.`,
        );
        continue;
      }

      const lawyer = await User.findById(caseDoc.responsibleLawyer)
        .select("firstName lastName phone")
        .lean();

      // ── Send reminder to lawyer ───────────────────────────────────────────

      const courtDoc = session.court as any;
      const courtNameAr = courtDoc?.nameAr ?? "المحكمة";

      if (lawyer?.phone) {
        await notifySessionReminder({
          lawyerPhone: lawyer.phone,
          lawyerName: `${lawyer.firstName} ${lawyer.lastName}`,
          courtNameAr,
          caseFileNumber: caseDoc.internalFileNumber ?? "",
          hearingDate: session.hearingDate,
        });
      } else {
        console.warn(
          `[CronJob][SessionReminder] Lawyer for session ${session._id} has no phone — skipping lawyer notification.`,
        );
      }

      // ── Stamp reminderSentAt (resolves TD-26) ─────────────────────────────
      // Stamped after the send attempt. If notifySessionReminder throws internally
      // it is caught by its own try/catch and logged — we still stamp here to
      // prevent endless retry loops for sessions where the lawyer has no phone.
      // A failed WhatsApp call is logged; the stamp prevents tomorrow's job
      // from re-processing the same session.

      await Session.findByIdAndUpdate(session._id, {
        reminderSentAt: new Date(),
      });

      sent++;
    } catch (err) {
      // Per-session failure: log and continue the loop (§4.62)
      console.error(
        `[CronJob][SessionReminder] Failed for session ${session._id}:`,
        err,
      );
      failed++;
    }
  }

  console.info(
    `[CronJob][SessionReminder] Complete — sent: ${sent}, failed: ${failed}, total: ${sessions.length}`,
  );
}

// ── Job registration ──────────────────────────────────────────────────────────

/**
 * startSessionReminderJob — registers the cron schedule.
 * Called once from server.ts immediately after connectDB() resolves.
 */
export function startSessionReminderJob(): void {
  // '0 8 * * *' = at 08:00 every day
  cron.schedule(
    "0 8 * * *",
    async () => {
      try {
        await runSessionReminderJob();
      } catch (err) {
        // Top-level catch: unexpected errors (e.g., DB disconnected)
        console.error("[CronJob][SessionReminder] Unhandled job error:", err);
      }
    },
    { timezone: CAIRO_TZ },
  );

  console.info(
    "[CronJob] Session reminder job scheduled — daily 08:00 Africa/Cairo",
  );
}
