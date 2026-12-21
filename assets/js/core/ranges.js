// Calendar and date-range arithmetic on "YYYY-MM-DD" strings.
//
// Design rules (Phase 2, Stage 1):
//  - PURE: nothing here reads the system clock. "Today" is always an argument.
//  - No Date objects for calendar maths. Dates are converted to a day number
//    (days since 1970-01-01) with integer civil-calendar arithmetic, so results
//    cannot change with the machine's timezone or DST rules.
//  - The only timezone-dependent function is `localDateOfTimestamp`, which turns
//    an instant (ISO string) into a local calendar date. Callers that need a
//    deterministic result inject `fixedOffsetDateConverter(minutes)` instead.
//  - Invalid input to arithmetic helpers throws RangeError (a caller bug);
//    `localDateOfTimestamp` / converters return null for unparseable instants.

import { isValidDateString } from "./dates.js";

/** Length of the "Upcoming" window on the dashboard, in days after today. */
export const UPCOMING_DAYS = 7;
/** 0 = Sunday ... 6 = Saturday. Weeks start on Monday by default. */
export const MONDAY = 1;

const MIN_YEAR = 100; // isValidDateString rejects years 0-99 (JS Date quirk)
const MAX_YEAR = 9999;
const pad = (n, w = 2) => String(n).padStart(w, "0");

function assertDate(value, name = "date") {
  if (!isValidDateString(value)) {
    throw new RangeError(`${name} must be a valid "YYYY-MM-DD" date, got ${JSON.stringify(value)}`);
  }
}

// ---- day numbers (Howard Hinnant's civil-calendar algorithms) ---------------

function daysFromCivil(y, m, d) {
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

function civilFromDays(z) {
  const zz = z + 719468;
  const era = Math.floor(zz / 146097);
  const doe = zz - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp + (mp < 10 ? 3 : -9);
  return [yoe + era * 400 + (m <= 2 ? 1 : 0), m, d];
}

/** Days since 1970-01-01 for a valid "YYYY-MM-DD". */
export function toDayNumber(date) {
  assertDate(date);
  return daysFromCivil(Number(date.slice(0, 4)), Number(date.slice(5, 7)), Number(date.slice(8, 10)));
}

/** Inverse of toDayNumber. Throws RangeError outside years 0100-9999. */
export function fromDayNumber(n) {
  if (!Number.isInteger(n)) throw new RangeError(`day number must be an integer, got ${n}`);
  const [y, m, d] = civilFromDays(n);
  if (y < MIN_YEAR || y > MAX_YEAR) throw new RangeError(`date out of supported range (year ${y})`);
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
}

// ---- arithmetic -------------------------------------------------------------

export function addDays(date, n) {
  if (!Number.isInteger(n)) throw new RangeError(`n must be an integer, got ${n}`);
  return fromDayNumber(toDayNumber(date) + n);
}

/** Whole days from `b` to `a` (a - b). Positive when `a` is later. */
export const diffDays = (a, b) => toDayNumber(a) - toDayNumber(b);

/** -1, 0, 1 for chronological comparison of two valid dates. */
export const compareDates = (a, b) => Math.sign(diffDays(a, b));

/** 0 = Sunday ... 6 = Saturday. 1970-01-01 was a Thursday. */
export const dayOfWeek = (date) => (((toDayNumber(date) + 4) % 7) + 7) % 7;

export function startOfWeek(date, weekStartsOn = MONDAY) {
  assertWeekStart(weekStartsOn);
  return addDays(date, -((dayOfWeek(date) - weekStartsOn + 7) % 7));
}

export const endOfWeek = (date, weekStartsOn = MONDAY) => addDays(startOfWeek(date, weekStartsOn), 6);

function assertWeekStart(w) {
  if (!Number.isInteger(w) || w < 0 || w > 6) throw new RangeError(`weekStartsOn must be 0-6, got ${w}`);
}

/** Inclusive range test. Invalid `date` (e.g. null) is simply "not in range". */
export function isDateInRange(date, start, end) {
  assertDate(start, "start");
  assertDate(end, "end");
  return isValidDateString(date) && date >= start && date <= end; // zero-padded ISO strings sort chronologically
}

/** The `n` consecutive days ending on `today`, oldest first. */
export function lastNDays(today, n) {
  if (!Number.isInteger(n) || n < 1) throw new RangeError(`n must be a positive integer, got ${n}`);
  const end = toDayNumber(today);
  return Array.from({ length: n }, (_, i) => fromDayNumber(end - (n - 1) + i));
}

/** Calendar week (Mon-Sun by default) containing `today`. */
export function weekRange(today, weekStartsOn = MONDAY) {
  return { start: startOfWeek(today, weekStartsOn), end: endOfWeek(today, weekStartsOn) };
}

/** The "upcoming" window: tomorrow through today + `days`, inclusive. */
export function upcomingWindow(today, days = UPCOMING_DAYS) {
  if (!Number.isInteger(days) || days < 1) throw new RangeError(`days must be a positive integer, got ${days}`);
  return { start: addDays(today, 1), end: addDays(today, days) };
}

/**
 * Where a FUTURE date falls on the Upcoming page:
 *   tomorrow  - exactly today + 1
 *   thisWeek  - after tomorrow, up to the end of the current calendar week
 *   later     - anything beyond that
 * Returns null for dates that are not after today. (On the last day of a week,
 * "this week" is empty and everything after tomorrow is "later".)
 */
export function bucketUpcoming(date, today, weekStartsOn = MONDAY) {
  assertDate(date);
  if (compareDates(date, today) <= 0) return null;
  if (date === addDays(today, 1)) return "tomorrow";
  return date <= endOfWeek(today, weekStartsOn) ? "thisWeek" : "later";
}

// ---- instants -> local calendar dates ---------------------------------------

/**
 * Local calendar date of an ISO timestamp, in the RUNTIME's timezone (the
 * browser's). This is the single timezone-dependent function in this module;
 * production code uses it, tests inject `fixedOffsetDateConverter` instead.
 * Returns null for anything unparseable.
 */
export function localDateOfTimestamp(iso) {
  if (typeof iso !== "string") return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const date = `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return isValidDateString(date) ? date : null;
}

/**
 * A converter with a fixed UTC offset (minutes east of UTC, e.g. IST = 330,
 * US Pacific standard = -480). Deterministic: independent of the machine's
 * timezone and of DST.
 */
export function fixedOffsetDateConverter(offsetMinutes) {
  if (!Number.isFinite(offsetMinutes)) throw new RangeError("offsetMinutes must be a number");
  return (iso) => {
    if (typeof iso !== "string") return null;
    const ms = Date.parse(iso);
    if (Number.isNaN(ms)) return null;
    try {
      return fromDayNumber(Math.floor((ms + offsetMinutes * 60000) / 86400000));
    } catch {
      return null; // outside supported years
    }
  };
}
