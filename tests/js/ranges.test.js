import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as rangesModule from "../../assets/js/core/ranges.js";
import { guarded, noClock } from "./no-clock.js";

process.env.TZ = "Asia/Kolkata"; // runtime zone for the one timezone-dependent function

const R = guarded(rangesModule);
const DAY_MS = 86400000;
const utcDay = (y, m, d) => Date.UTC(y, m - 1, d) / DAY_MS;

describe("clock guard (test infrastructure)", () => {
  it("throws on system clock reads and restores Date afterwards", () => {
    const Real = globalThis.Date;
    assert.throws(() => noClock(() => new Date()), /system clock/);
    assert.throws(() => noClock(() => Date.now()), /system clock/);
    assert.equal(noClock(() => new Date(0).getTime()), 0, "explicit dates still work");
    assert.equal(globalThis.Date, Real);
    assert.doesNotThrow(() => new Date());
  });
});

describe("day numbers", () => {
  it("known anchors", () => {
    assert.equal(R.toDayNumber("1970-01-01"), 0);
    assert.equal(R.toDayNumber("1970-01-02"), 1);
    assert.equal(R.toDayNumber("1969-12-31"), -1);
    assert.equal(R.toDayNumber("2000-02-29"), utcDay(2000, 2, 29));
    assert.equal(R.fromDayNumber(0), "1970-01-01");
  });

  it("matches Date.UTC for every day 1900-2200 and round-trips (leap years, centuries)", () => {
    let n = utcDay(1900, 1, 1);
    const end = utcDay(2200, 12, 31);
    for (let y = 1900, m = 1, d = 1; n <= end; n++) {
      const s = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      assert.equal(R.toDayNumber(s), n, s);
      assert.equal(R.fromDayNumber(n), s, s);
      assert.equal(R.dayOfWeek(s), new Date(n * DAY_MS).getUTCDay(), `weekday ${s}`);
      const dim = [31, y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
      if (++d > dim) { d = 1; if (++m > 12) { m = 1; y++; } }
    }
  });

  it("rejects non-integers and invalid dates", () => {
    assert.throws(() => R.fromDayNumber(1.5), RangeError);
    assert.throws(() => R.fromDayNumber(NaN), RangeError);
    for (const bad of ["2026-02-31", "2026-2-3", "", null, undefined, 20261208, "Dec 8", "2026-13-01"]) {
      assert.throws(() => R.toDayNumber(bad), RangeError, String(bad));
    }
  });

  it("supports years 0100-9999 and throws beyond", () => {
    assert.equal(R.addDays("9999-12-30", 1), "9999-12-31");
    assert.throws(() => R.addDays("9999-12-31", 1), RangeError);
    assert.equal(R.addDays("0100-01-02", -1), "0100-01-01");
    assert.throws(() => R.addDays("0100-01-01", -1), RangeError);
  });
});

describe("addDays / diffDays / compareDates", () => {
  it("month, year and leap-day boundaries", () => {
    assert.equal(R.addDays("2026-12-31", 1), "2027-01-01");
    assert.equal(R.addDays("2027-01-01", -1), "2026-12-31");
    assert.equal(R.addDays("2026-02-28", 1), "2026-03-01", "2026 is not a leap year");
    assert.equal(R.addDays("2028-02-28", 1), "2028-02-29");
    assert.equal(R.addDays("2028-02-29", 1), "2028-03-01");
    assert.equal(R.addDays("2100-02-28", 1), "2100-03-01", "2100 is not a leap year");
    assert.equal(R.addDays("2000-02-28", 1), "2000-02-29", "2000 is a leap year");
    assert.equal(R.addDays("2026-12-08", 0), "2026-12-08");
    assert.equal(R.addDays("2026-12-08", 365), "2027-12-08");
    assert.equal(R.addDays("2026-12-08", -3650), "2016-12-10");
  });

  it("n must be an integer", () => {
    for (const bad of [1.5, NaN, "1", null, undefined, Infinity]) assert.throws(() => R.addDays("2026-12-08", bad), RangeError, String(bad));
  });

  it("diffDays and compareDates", () => {
    assert.equal(R.diffDays("2026-12-08", "2026-12-01"), 7);
    assert.equal(R.diffDays("2026-12-01", "2026-12-08"), -7);
    assert.equal(R.diffDays("2027-03-01", "2027-02-01"), 28);
    assert.equal(R.diffDays("2026-12-08", "2026-12-08"), 0);
    assert.equal(R.compareDates("2026-12-07", "2026-12-08"), -1);
    assert.equal(R.compareDates("2026-12-08", "2026-12-08"), 0);
    assert.equal(R.compareDates("2027-01-01", "2026-12-31"), 1);
  });
});

describe("weeks", () => {
  it("dayOfWeek anchors (0 = Sunday)", () => {
    assert.equal(R.dayOfWeek("1970-01-01"), 4);
    assert.equal(R.dayOfWeek("2000-01-01"), 6);
    assert.equal(R.dayOfWeek("2026-12-07"), 1, "Monday");
    assert.equal(R.dayOfWeek("2026-12-08"), 2, "Tuesday");
    assert.equal(R.dayOfWeek("2026-12-13"), 0, "Sunday");
  });

  it("startOfWeek / endOfWeek: Monday-based by default", () => {
    assert.equal(R.startOfWeek("2026-12-08"), "2026-12-07");
    assert.equal(R.startOfWeek("2026-12-07"), "2026-12-07", "Monday is its own start");
    assert.equal(R.startOfWeek("2026-12-13"), "2026-12-07", "Sunday belongs to the week that started Monday");
    assert.equal(R.endOfWeek("2026-12-08"), "2026-12-13");
    assert.equal(R.startOfWeek("2027-01-01"), "2026-12-28", "across a year boundary");
    assert.deepEqual(R.weekRange("2026-12-08"), { start: "2026-12-07", end: "2026-12-13" });
  });

  it("Sunday-based weeks", () => {
    assert.equal(R.startOfWeek("2026-12-08", 0), "2026-12-06");
    assert.equal(R.endOfWeek("2026-12-08", 0), "2026-12-12");
    assert.equal(R.startOfWeek("2026-12-06", 0), "2026-12-06");
  });

  it("invalid week start throws", () => {
    for (const bad of [7, -1, 1.5, "1", null]) assert.throws(() => R.startOfWeek("2026-12-08", bad), RangeError, String(bad));
  });
});

describe("ranges", () => {
  it("isDateInRange is inclusive and treats invalid dates as outside", () => {
    assert.equal(R.isDateInRange("2026-12-08", "2026-12-08", "2026-12-10"), true);
    assert.equal(R.isDateInRange("2026-12-10", "2026-12-08", "2026-12-10"), true);
    assert.equal(R.isDateInRange("2026-12-11", "2026-12-08", "2026-12-10"), false);
    assert.equal(R.isDateInRange("2026-12-07", "2026-12-08", "2026-12-10"), false);
    for (const bad of [null, undefined, "", "garbage", "2026-02-31", 5]) assert.equal(R.isDateInRange(bad, "2026-12-08", "2026-12-10"), false, String(bad));
    assert.throws(() => R.isDateInRange("2026-12-08", "bad", "2026-12-10"), RangeError);
  });

  it("lastNDays: oldest first, ends today, crosses month and leap boundaries", () => {
    assert.deepEqual(R.lastNDays("2026-12-08", 7), ["2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08"]);
    assert.deepEqual(R.lastNDays("2026-03-02", 5), ["2026-02-26", "2026-02-27", "2026-02-28", "2026-03-01", "2026-03-02"]);
    assert.deepEqual(R.lastNDays("2028-03-01", 3), ["2028-02-28", "2028-02-29", "2028-03-01"]);
    assert.deepEqual(R.lastNDays("2027-01-02", 3), ["2026-12-31", "2027-01-01", "2027-01-02"]);
    assert.deepEqual(R.lastNDays("2026-12-08", 1), ["2026-12-08"]);
    assert.equal(R.lastNDays("2026-12-08", 365).length, 365);
    for (const bad of [0, -1, 1.5, NaN, "7", undefined]) assert.throws(() => R.lastNDays("2026-12-08", bad), RangeError, String(bad));
    assert.throws(() => R.lastNDays("bad", 7), RangeError);
  });

  it("upcomingWindow: tomorrow .. today + 7 by default", () => {
    assert.deepEqual(R.upcomingWindow("2026-12-08"), { start: "2026-12-09", end: "2026-12-15" });
    assert.deepEqual(R.upcomingWindow("2026-12-28", 7), { start: "2026-12-29", end: "2027-01-04" });
    assert.deepEqual(R.upcomingWindow("2026-12-08", 1), { start: "2026-12-09", end: "2026-12-09" });
    assert.equal(R.UPCOMING_DAYS, 7);
    for (const bad of [0, -2, 2.5]) assert.throws(() => R.upcomingWindow("2026-12-08", bad), RangeError);
  });
});

describe("bucketUpcoming", () => {
  // 2026-12-07 Mon, 08 Tue, 12 Sat, 13 Sun, 14 Mon
  it("Tuesday: tomorrow / this week / later", () => {
    assert.equal(R.bucketUpcoming("2026-12-09", "2026-12-08"), "tomorrow");
    assert.equal(R.bucketUpcoming("2026-12-10", "2026-12-08"), "thisWeek");
    assert.equal(R.bucketUpcoming("2026-12-13", "2026-12-08"), "thisWeek", "Sunday is the last day of the week");
    assert.equal(R.bucketUpcoming("2026-12-14", "2026-12-08"), "later");
    assert.equal(R.bucketUpcoming("2099-01-01", "2026-12-08"), "later");
  });

  it("today and the past are not upcoming", () => {
    assert.equal(R.bucketUpcoming("2026-12-08", "2026-12-08"), null);
    assert.equal(R.bucketUpcoming("2026-12-07", "2026-12-08"), null);
    assert.equal(R.bucketUpcoming("2020-01-01", "2026-12-08"), null);
  });

  it("Saturday: tomorrow is Sunday, everything after is later", () => {
    assert.equal(R.bucketUpcoming("2026-12-13", "2026-12-12"), "tomorrow");
    assert.equal(R.bucketUpcoming("2026-12-14", "2026-12-12"), "later");
  });

  it("Sunday: 'this week' is empty", () => {
    assert.equal(R.bucketUpcoming("2026-12-14", "2026-12-13"), "tomorrow");
    assert.equal(R.bucketUpcoming("2026-12-15", "2026-12-13"), "later");
  });

  it("Monday: whole week ahead is this week", () => {
    assert.equal(R.bucketUpcoming("2026-12-08", "2026-12-07"), "tomorrow");
    assert.equal(R.bucketUpcoming("2026-12-13", "2026-12-07"), "thisWeek");
    assert.equal(R.bucketUpcoming("2026-12-14", "2026-12-07"), "later");
  });

  it("honours a Sunday week start", () => {
    assert.equal(R.bucketUpcoming("2026-12-13", "2026-12-12", 0), "tomorrow");
    assert.equal(R.bucketUpcoming("2026-12-14", "2026-12-12", 0), "later");
    assert.equal(R.bucketUpcoming("2026-12-15", "2026-12-13", 0), "thisWeek");
  });

  it("year boundary", () => {
    assert.equal(R.bucketUpcoming("2027-01-01", "2026-12-31"), "tomorrow");
    assert.equal(R.bucketUpcoming("2027-01-03", "2026-12-31"), "thisWeek", "Thu Dec 31 -> week ends Sun Jan 3");
    assert.equal(R.bucketUpcoming("2027-01-04", "2026-12-31"), "later");
  });

  it("invalid dates throw", () => {
    assert.throws(() => R.bucketUpcoming(null, "2026-12-08"), RangeError);
    assert.throws(() => R.bucketUpcoming("2026-12-09", "bad"), RangeError);
  });
});

describe("fixedOffsetDateConverter (deterministic timezone boundaries)", () => {
  const at = (offset, iso) => R.fixedOffsetDateConverter(offset)(iso);

  it("India (+05:30): the last second of a day and the first second of the next", () => {
    assert.equal(at(330, "2026-12-07T18:29:59Z"), "2026-12-07");
    assert.equal(at(330, "2026-12-07T18:30:00Z"), "2026-12-08");
    assert.equal(at(330, "2026-12-07T18:30:00.000Z"), "2026-12-08");
  });

  it("UTC", () => {
    assert.equal(at(0, "2026-12-07T23:59:59Z"), "2026-12-07");
    assert.equal(at(0, "2026-12-08T00:00:00Z"), "2026-12-08");
  });

  it("US Pacific standard (-08:00)", () => {
    assert.equal(at(-480, "2026-12-08T07:59:59Z"), "2026-12-07");
    assert.equal(at(-480, "2026-12-08T08:00:00Z"), "2026-12-08");
  });

  it("extremes: UTC+14 and UTC-12", () => {
    assert.equal(at(840, "2026-12-07T09:59:59Z"), "2026-12-07");
    assert.equal(at(840, "2026-12-07T10:00:00Z"), "2026-12-08");
    assert.equal(at(-720, "2026-12-08T11:59:59Z"), "2026-12-07");
    assert.equal(at(-720, "2026-12-08T12:00:00Z"), "2026-12-08");
  });

  it("fractional-hour zone (Nepal +05:45)", () => {
    assert.equal(at(345, "2026-12-07T18:14:59Z"), "2026-12-07");
    assert.equal(at(345, "2026-12-07T18:15:00Z"), "2026-12-08");
  });

  it("instants before 1970 and across year/leap boundaries", () => {
    assert.equal(at(0, "1969-12-31T23:59:59Z"), "1969-12-31");
    assert.equal(at(0, "1970-01-01T00:00:00Z"), "1970-01-01");
    assert.equal(at(330, "2026-12-31T18:30:00Z"), "2027-01-01");
    assert.equal(at(0, "2028-02-29T23:59:59Z"), "2028-02-29");
    assert.equal(at(0, "2028-02-29T23:59:59Z"), "2028-02-29");
  });

  it("offset timestamps in the input are respected", () => {
    assert.equal(at(0, "2026-12-08T00:30:00+05:30"), "2026-12-07");
    assert.equal(at(330, "2026-12-08T00:30:00+05:30"), "2026-12-08");
  });

  it("unparseable or non-string input yields null, never throws", () => {
    for (const bad of ["", "nope", "2026-13-45T00:00:00Z", null, undefined, 5, {}, []]) assert.equal(at(330, bad), null, String(bad));
    assert.equal(at(0, "+275760-09-13T00:00:00.000Z"), null, "beyond supported years");
  });

  it("offset must be a finite number", () => {
    for (const bad of [NaN, Infinity, "330", undefined]) assert.throws(() => R.fixedOffsetDateConverter(bad), RangeError, String(bad));
  });
});

describe("localDateOfTimestamp (runtime timezone)", () => {
  const withTz = (tz, fn) => {
    const prev = process.env.TZ;
    process.env.TZ = tz;
    try { return fn(); } finally { process.env.TZ = prev; }
  };

  it("uses the machine's timezone (Asia/Kolkata)", () => {
    assert.equal(R.localDateOfTimestamp("2026-12-07T18:29:59Z"), "2026-12-07");
    assert.equal(R.localDateOfTimestamp("2026-12-07T18:30:00Z"), "2026-12-08");
  });

  it("is DST-aware (America/Los_Angeles)", () => {
    withTz("America/Los_Angeles", () => {
      assert.equal(R.localDateOfTimestamp("2026-12-08T07:59:59Z"), "2026-12-07"); // PST
      assert.equal(R.localDateOfTimestamp("2026-12-08T08:00:00Z"), "2026-12-08");
      assert.equal(R.localDateOfTimestamp("2026-07-08T06:59:59Z"), "2026-07-07"); // PDT
      assert.equal(R.localDateOfTimestamp("2026-07-08T07:00:00Z"), "2026-07-08");
    });
  });

  it("returns null for invalid input", () => {
    for (const bad of ["", "nope", null, undefined, 123]) assert.equal(R.localDateOfTimestamp(bad), null, String(bad));
  });
});
