import { test } from "node:test";
import assert from "node:assert/strict";
import { parisMonthRange, parisDateString, previousMonth, nextMonth, isLastWorkdayOfMonth, daysInMonth, assertMonth } from "../src/lib/time.js";

test("parisMonthRange handles CEST (October) start and CET end", () => {
  const { startMs, endMs } = parisMonthRange("2026-10");
  // 2026-10-01 00:00 Paris = 2026-09-30T22:00Z (UTC+2)
  assert.equal(new Date(startMs).toISOString(), "2026-09-30T22:00:00.000Z");
  // 2026-11-01 00:00 Paris = 2026-10-31T23:00Z (UTC+1 after DST ends on Oct 25)
  assert.equal(new Date(endMs).toISOString(), "2026-10-31T23:00:00.000Z");
});

test("parisDateString converts late-evening UTC to next Paris day", () => {
  assert.equal(parisDateString(Date.parse("2026-07-15T22:30:00Z")), "2026-07-16");
  assert.equal(parisDateString(Date.parse("2026-01-15T22:30:00Z")), "2026-01-15");
});

test("previousMonth and nextMonth wrap years", () => {
  assert.equal(previousMonth("2026-01"), "2025-12");
  assert.equal(nextMonth("2026-12"), "2027-01");
  assert.throws(() => assertMonth("2026-13"));
});

test("isLastWorkdayOfMonth picks Friday when month ends on weekend", () => {
  // 2026-05-31 is Sunday → last workday is Friday 2026-05-29
  assert.equal(isLastWorkdayOfMonth("2026-05-29"), true);
  assert.equal(isLastWorkdayOfMonth("2026-05-31"), false);
  // 2026-10-30 is Friday and the 31st is Saturday
  assert.equal(isLastWorkdayOfMonth("2026-10-30"), true);
  assert.equal(daysInMonth("2028-02"), 29);
});
