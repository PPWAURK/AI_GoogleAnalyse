import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDailyCounts, diffDaily, windowStartMs } from "../src/nodes/daily-counts.js";

const NOW = Date.parse("2026-11-25T02:30:00Z"); // Nov 25 03:30 Paris
const review = (iso, rating) => ({ created_at: Date.parse(iso), rating });

test("windowStartMs is Paris midnight N days before today", () => {
  assert.equal(windowStartMs(NOW, 70), Date.parse("2026-09-15T22:00:00Z"), "Sep 16 00:00 Paris (CEST)");
  assert.equal(windowStartMs(NOW, 0), Date.parse("2026-11-24T23:00:00Z"), "today 00:00 Paris (CET)");
});

test("buildDailyCounts groups all reviews by Paris date and counts 3-star-or-lower as negative", () => {
  const rows = buildDailyCounts("A", [
    review("2026-10-20T10:00:00Z", 5),
    review("2026-10-20T18:00:00Z", 2),
    review("2026-10-20T21:30:00Z", 3),
    review("2026-10-21T08:00:00Z", 4),
  ], windowStartMs(NOW, 60), NOW);
  const byKey = Object.fromEntries(rows.map((r) => [r.daily_key, r]));
  assert.equal(byKey["A:2026-10-20"].total_count, 3);
  assert.equal(byKey["A:2026-10-20"].negative_count, 2);
  assert.equal(byKey["A:2026-10-21"].total_count, 1);
  assert.equal(byKey["A:2026-10-21"].negative_count, 0);
  assert.equal(byKey["A:2026-10-20"].store_id, "A");
  assert.equal(byKey["A:2026-10-20"].review_date, Date.parse("2026-10-19T22:00:00Z"), "Paris midnight of Oct 20");
});

test("a review just after Paris midnight belongs to the next Paris day", () => {
  const rows = buildDailyCounts("A", [review("2026-10-20T22:30:00Z", 5)], windowStartMs(NOW, 60), NOW);
  assert.equal(rows[0].daily_key, "A:2026-10-21");
});

test("reviews older than the window are ignored", () => {
  const rows = buildDailyCounts("A", [review("2026-01-05T10:00:00Z", 1), review("2026-11-20T10:00:00Z", 5)], windowStartMs(NOW, 30), NOW);
  assert.deepEqual(rows.map((r) => r.daily_key), ["A:2026-11-20"]);
});

test("diffDaily creates new days, updates changed days and zeroes days that disappeared", () => {
  const computed = [
    { daily_key: "A:2026-10-20", store_id: "A", review_date: 1, total_count: 3, negative_count: 1, updated_at: NOW },
    { daily_key: "A:2026-10-21", store_id: "A", review_date: 2, total_count: 2, negative_count: 0, updated_at: NOW },
  ];
  const existing = [
    { record_id: "r1", daily_key: "A:2026-10-20", total_count: 3, negative_count: 1, review_date: 1 }, // 不变
    { record_id: "r2", daily_key: "A:2026-10-19", total_count: 4, negative_count: 1, review_date: 0 }, // 评论被删，应清零
    { record_id: "r3", daily_key: "A:2026-10-21", total_count: 1, negative_count: 0, review_date: 2 }, // 变化
  ];
  const { toCreate, toUpdate, unchanged } = diffDaily(computed, existing, NOW);
  assert.equal(toCreate.length, 0);
  assert.equal(unchanged, 1);
  const byId = Object.fromEntries(toUpdate.map((u) => [u.record_id, u.fields]));
  assert.equal(byId.r3.total_count, 2);
  assert.equal(byId.r2.total_count, 0);
  assert.equal(byId.r2.negative_count, 0);
  assert.equal("r1" in byId, false);
});

test("diffDaily creates rows that do not exist yet", () => {
  const computed = [{ daily_key: "A:2026-10-22", store_id: "A", review_date: 3, total_count: 1, negative_count: 0, updated_at: NOW }];
  const { toCreate } = diffDaily(computed, [], NOW);
  assert.equal(toCreate.length, 1);
  assert.equal(toCreate[0].fields.daily_key, "A:2026-10-22");
});
