import { test } from "node:test";
import assert from "node:assert/strict";
import { cycleRange, parisMonthRange, cycleMonthOf, lastCompletedCycle, CYCLE_CUTOFF_DAY } from "../src/lib/time.js";
import { computeStoreMetrics, countNewReviewsByStore } from "../src/nodes/compute-monthly-metrics.js";

const NOW = Date.parse("2026-11-25T05:00:00Z");

test("cycleRange with cutoff 0 equals the calendar month", () => {
  assert.deepEqual(cycleRange("2026-10", 0), parisMonthRange("2026-10"));
});

test("cycleRange(2026-10, 25) runs from Oct 25 00:00 to Nov 25 00:00 Paris", () => {
  const { startMs, endMs } = cycleRange("2026-10", 25);
  assert.equal(startMs, Date.parse("2026-10-24T22:00:00Z"), "Oct 25 00:00 CEST");
  assert.equal(endMs, Date.parse("2026-11-24T23:00:00Z"), "Nov 25 00:00 CET");
});

test("cycleRange rejects an invalid cutoff day", () => {
  assert.throws(() => cycleRange("2026-10", 28), /cutoffDay/);
  assert.throws(() => cycleRange("2026-10", -1), /cutoffDay/);
});

test("countNewReviewsByStore sums daily rows by the 25th-to-25th cycle", () => {
  const row = (iso, total) => ({ store_id: "A", review_date: Date.parse(iso), total_count: total });
  const counts = countNewReviewsByStore([
    row("2026-10-23T22:00:00Z", 7), // Oct 24 00:00 Paris → previous cycle
    row("2026-10-24T22:00:00Z", 2), // Oct 25 00:00 Paris → this cycle
    row("2026-11-23T23:00:00Z", 3), // Nov 24 00:00 Paris → this cycle
    row("2026-11-24T23:00:00Z", 8), // Nov 25 00:00 Paris → next cycle
  ], "2026-10", 25);
  assert.equal(counts.get("A"), 5);
});

// 采集时刻：当天中午 UTC（巴黎同一天），模拟工作流 A 写入的 nowMs
const snap = (date, total, avg = 4.8) => ({
  store_id: "A", observed_date: Date.parse(`${date}T12:00:00Z`), review_total: total, average_rating: avg, source: "GOOGLE_API", capture_status: "OK",
});

test("computeStoreMetrics picks the Oct 25 and Nov 25 snapshots for the October cycle", () => {
  const snaps = [
    snap("2026-09-25", 900),
    snap("2026-10-25", 1000),
    snap("2026-11-04", 1010), // mid-cycle, must not win
    snap("2026-11-25", 1042, 4.9),
  ];
  const row = computeStoreMetrics({ store_id: "A", collection_mode: "GBP_API" }, snaps, 42, "2026-10", NOW, 25);
  assert.equal(row.start_total, 1000);
  assert.equal(row.end_total, 1042);
  assert.equal(row.net_growth, 42);
  assert.equal(row.new_reviews_by_date, 42);
  assert.equal(row.data_quality, "COMPLETE");
  assert.equal(row.anomaly_note, "", "snapshots on the cutoff day count as strict cycle ends");
});

test("a snapshot 5 days before the cycle end is flagged as non-strict", () => {
  const snaps = [snap("2026-10-25", 1000), snap("2026-11-20", 1030)];
  const row = computeStoreMetrics({ store_id: "A", collection_mode: "GBP_API" }, snaps, null, "2026-10", NOW, 25);
  assert.match(row.anomaly_note, /非严格月末：本月快照日期 2026-11-20/);
});

test("the project cycle is the 25th to the 25th", () => {
  assert.equal(CYCLE_CUTOFF_DAY, 25);
});

test("cycleMonthOf names a date by the month its cycle started in", () => {
  assert.equal(cycleMonthOf(Date.parse("2026-10-24T21:00:00Z"), 25), "2026-09", "Oct 24 23:00 Paris is still the Sep 25 cycle");
  assert.equal(cycleMonthOf(Date.parse("2026-10-24T22:00:00Z"), 25), "2026-10", "Oct 25 00:00 Paris opens the Oct cycle");
  assert.equal(cycleMonthOf(Date.parse("2026-11-10T12:00:00Z"), 25), "2026-10");
  assert.equal(cycleMonthOf(Date.parse("2027-01-10T12:00:00Z"), 25), "2026-12", "crosses the year boundary");
  assert.equal(cycleMonthOf(Date.parse("2026-11-10T12:00:00Z"), 0), "2026-11", "cutoff 0 is the calendar month");
});

test("lastCompletedCycle is the cycle that just ended", () => {
  assert.equal(lastCompletedCycle(Date.parse("2026-11-26T05:00:00Z"), 25), "2026-10");
  assert.equal(lastCompletedCycle(Date.parse("2026-11-12T12:00:00Z"), 25), "2026-09", "Oct 25 - Nov 25 is still running");
  assert.equal(lastCompletedCycle(Date.parse("2026-11-12T12:00:00Z"), 0), "2026-10");
});

test("cycleLabel prints the cycle's date range the way the dashboard slicer does", async () => {
  const { cycleLabel } = await import("../src/lib/time.js");
  assert.equal(cycleLabel("2026-10", 25), "2026/10/25-2026/11/25");
  assert.equal(cycleLabel("2026-12", 25), "2026/12/25-2027/01/25");
  assert.equal(cycleLabel("2026-10", 0), "2026/10/01-2026/10/31");
});
