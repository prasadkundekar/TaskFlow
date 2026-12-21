import test from "node:test";
import assert from "node:assert/strict";

process.env.TZ = "Asia/Kolkata"; // the timezone that exposed the original bug

const { todayLocal, isValidDateString, isPastDate, dateToLocalString } = await import("../../assets/js/core/dates.js");

test("todayLocal uses local calendar date, not UTC", () => {
  // 00:30 IST on Dec 8 is still Dec 7 in UTC
  assert.equal(todayLocal(new Date(2026, 11, 8, 0, 30)), "2026-12-08");
  assert.equal(todayLocal(new Date(2026, 11, 7, 23, 59)), "2026-12-07");
});

test("REGRESSION: a task due today is not in the past (old code rejected it after 05:30 IST)", () => {
  const nowIst = new Date(2026, 11, 7, 15, 20);
  const old = new Date("2026-12-07") < nowIst; // what the old code effectively did
  assert.equal(old, true, "documents the original bug");
  assert.equal(isPastDate("2026-12-07", todayLocal(nowIst)), false);
});

test("isPastDate compares calendar days", () => {
  assert.equal(isPastDate("2026-12-06", "2026-12-07"), true);
  assert.equal(isPastDate("2026-12-08", "2026-12-07"), false);
});

test("isValidDateString is strict", () => {
  assert.equal(isValidDateString("2026-02-28"), true);
  assert.equal(isValidDateString("2026-02-31"), false);
  assert.equal(isValidDateString("2026-2-3"), false);
  assert.equal(isValidDateString("Due Date: 2026-12-07"), false);
  assert.equal(isValidDateString(null), false);
});

test("dateToLocalString handles invalid dates", () => {
  assert.equal(dateToLocalString(new Date("nope")), null);
});
