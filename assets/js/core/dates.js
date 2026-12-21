// Date helpers. Due dates are stored as local calendar dates ("YYYY-MM-DD").
// They are compared as strings, never through `new Date("YYYY-MM-DD")`, which
// parses as UTC midnight and made "today" look like the past in timezones
// ahead of UTC (e.g. India after 05:30).

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const pad = (n) => String(n).padStart(2, "0");

/** Local calendar date of `now` as "YYYY-MM-DD". */
export function todayLocal(now = new Date()) {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Strict check: correct format AND a real calendar date (rejects 2026-02-31). */
export function isValidDateString(value) {
  if (typeof value !== "string") return false;
  const m = DATE_RE.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const probe = new Date(y, mo - 1, d);
  return (
    probe.getFullYear() === y && probe.getMonth() === mo - 1 && probe.getDate() === d
  );
}

/** True when `dateStr` is strictly before `today` (both "YYYY-MM-DD"). */
export function isPastDate(dateStr, today = todayLocal()) {
  return isValidDateString(dateStr) && dateStr < today;
}

/** Convert a Date to local "YYYY-MM-DD" (null if the Date is invalid). */
export function dateToLocalString(date) {
  return Number.isNaN(date.getTime()) ? null : todayLocal(date);
}
