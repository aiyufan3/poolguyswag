/**
 * Best-effort conversion of the reset prose printed by Claude Code's /usage
 * ("3pm", "Dec 14, 7am", "Dec 14, 6:59am") into an RFC 3339 instant, using
 * the IANA time zone printed next to it. Anything we cannot parse with
 * confidence returns undefined; the caller then keeps the raw prose instead.
 */
import { toMs } from '../model.mjs';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

// [month day[, year][,| at]] hour[:minute][am|pm]
const RESET_RE =
  /^(?:([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?(?:\s*,\s*|\s+at\s+|\s+))?(\d{1,2})(?::(\d{2}))?(?:\s*([ap])\.?m\.?)?$/i;

const formatters = new Map();

/** Wall-clock parts of an instant in a zone. Throws RangeError for unknown zones. */
function zoneParts(timeZone, ms) {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(timeZone, formatter);
  }
  const parts = {};
  for (const { type, value } of formatter.formatToParts(new Date(ms))) {
    if (type !== 'literal') parts[type] = Number(value);
  }
  return parts;
}

/** Offset of the zone from UTC at an instant, in ms (east of UTC is positive). */
function zoneOffsetMs(timeZone, ms) {
  const p = zoneParts(timeZone, ms);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

/**
 * Wall-clock time in a zone -> epoch ms. Day and month overflow is allowed
 * (day 32 rolls into the next month), which makes "tomorrow" trivial.
 */
export function zonedTimeToUtc({ year, month, day, hour = 0, minute = 0 }, timeZone) {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const firstGuess = wall - zoneOffsetMs(timeZone, wall);
  // Second pass: the offset at the guessed instant is the right one, also
  // across daylight-saving changes.
  return wall - zoneOffsetMs(timeZone, firstGuess);
}

/** The machine's own IANA zone, used when the prose names none. */
export function localTimeZone() {
  return new Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/**
 * Resolve reset prose to an RFC 3339 string.
 *
 * - "Dec 14, 7am": the year is not printed; we take the occurrence closest to now.
 * - "3pm": the next 3pm in the zone. If that would be further away than the
 *   window is long, the reset just passed, so the previous 3pm is returned.
 *
 * @param {string} raw        Prose after "resets", without the "(Zone)" suffix.
 * @param {string} [timeZone] IANA zone printed by the CLI.
 * @param {Date|number|string} [now]
 * @param {{ windowMs?: number, defaultTimeZone?: string }} [options]
 * @returns {string|undefined}
 */
export function resolveReset(raw, timeZone, now = Date.now(), { windowMs, defaultTimeZone } = {}) {
  const match = RESET_RE.exec(String(raw ?? '').trim());
  const nowMs = toMs(now);
  if (!match || nowMs === undefined) return undefined;
  const [, monthName, dayText, yearText, hourText, minuteText, meridiem] = match;

  let hour = Number(hourText);
  const minute = minuteText === undefined ? 0 : Number(minuteText);
  if (minute > 59) return undefined;
  if (meridiem) {
    if (hour < 1 || hour > 12) return undefined;
    hour = (hour % 12) + (meridiem.toLowerCase() === 'p' ? 12 : 0);
  } else if (minuteText === undefined || hour > 23) {
    return undefined; // a bare "3" is too ambiguous to trust
  }

  try {
    const zone = timeZone?.trim() || defaultTimeZone || localTimeZone();
    const today = zoneParts(zone, nowMs);
    let resolved;

    if (monthName) {
      const month = MONTHS.indexOf(monthName.slice(0, 3).toLowerCase()) + 1;
      const day = Number(dayText);
      if (month === 0 || day < 1 || day > 31) return undefined;
      const years = yearText ? [Number(yearText)] : [today.year - 1, today.year, today.year + 1];
      const candidates = years.map((year) => zonedTimeToUtc({ year, month, day, hour, minute }, zone));
      resolved = candidates.reduce((best, t) => (Math.abs(t - nowMs) < Math.abs(best - nowMs) ? t : best));
    } else {
      const candidates = [-1, 0, 1].map((shift) =>
        zonedTimeToUtc({ year: today.year, month: today.month, day: today.day + shift, hour, minute }, zone),
      );
      const upcoming = candidates.find((t) => t >= nowMs);
      const previous = candidates.filter((t) => t < nowMs).pop();
      const horizon = (windowMs ?? DAY_MS) + HOUR_MS; // an hour of slack for rounded times
      resolved = upcoming !== undefined && (upcoming - nowMs <= horizon || previous === undefined) ? upcoming : previous;
    }
    return resolved === undefined ? undefined : new Date(resolved).toISOString();
  } catch {
    return undefined; // unknown time zone or out-of-range date
  }
}
