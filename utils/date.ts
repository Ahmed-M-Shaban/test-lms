import { endOfDay, endOfWeek, startOfDay, startOfWeek } from "date-fns";
import { fromZonedTime, toZonedTime } from "date-fns-tz";

/**
 * Cairo timezone identifier.
 * Africa/Cairo is UTC+2 (EET) with no DST since 2011.
 * TD-27: If the work week or timezone needs to change, this constant
 * and the boundary helpers below are the single change point.
 */
const CAIRO_TZ = "Africa/Cairo";

/**
 * Compute start-of-day and end-of-day in Cairo time, returned as UTC Date objects.
 *
 * Why not naïve UTC midnight:
 *   Sessions are stored in UTC. A session at 23:00 UTC is 01:00 Cairo time the
 *   next calendar day. Using UTC midnight boundaries would silently include or
 *   exclude sessions in the wrong day from the lawyer's perspective.
 *
 * TD-27: To change timezone or day boundaries, edit CAIRO_TZ and this helper.
 */
export function getDayBoundariesUTC(date: Date): { start: Date; end: Date } {
  const zoned = toZonedTime(date, CAIRO_TZ);
  return {
    start: fromZonedTime(startOfDay(zoned), CAIRO_TZ),
    end: fromZonedTime(endOfDay(zoned), CAIRO_TZ),
  };
}

/**
 * Compute start-of-week and end-of-week in Cairo time, returned as UTC Date objects.
 *
 * Egyptian work week: Sunday–Thursday.
 * Calendar display week: Sunday–Saturday (full 7-day week).
 * date-fns weekStartsOn: 0 = Sunday (correct for Egypt).
 *
 * The frontend is expected to visually de-emphasize Friday and Saturday
 * (non-working days). The backend returns all 7 days without filtering.
 *
 * TD-27: Week definition is isolated here — single change point if needed.
 */
export function getWeekBoundariesUTC(date: Date): { start: Date; end: Date } {
  const zoned = toZonedTime(date, CAIRO_TZ);
  return {
    start: fromZonedTime(
      startOfWeek(zoned, { weekStartsOn: 0 }), // 0 = Sunday
      CAIRO_TZ,
    ),
    end: fromZonedTime(endOfWeek(zoned, { weekStartsOn: 0 }), CAIRO_TZ),
  };
}
