import { test } from "node:test";
import assert from "node:assert/strict";
import { run as compute, computeStoreMetrics, countNewReviewsByStore } from "../src/nodes/compute-monthly-metrics.js";

const NOW = Date.parse("2026-11-01T05:00:00Z");
const t = (s) => [{ type: "text", text: s }];
const page = (items) => [{ json: { code: 0, data: { items } } }];
// 每日计数行（Review_Daily）：review_date 为巴黎当天 00:00
const daily = (store, date, total) => ({ record_id: `d-${store}-${date}`, fields: { store_id: t(store), review_date: Date.parse(`${date}T00:00:00+0${date >= "2026-10-25" ? 1 : 2}:00`), total_count: total, negative_count: 0 } });
const snap = (id, store, date, total, avg, source = "GOOGLE_API", status = "OK") => ({
  record_id: id,
  fields: { snapshot_key: t(`${store}:${date}`), store_id: t(store), observed_date: Date.parse(`${date}T02:00:00Z`), review_total: total, average_rating: avg, source, capture_status: status },
});

test("COMPLETE month with matching net growth and by-date count", () => {
  const stores = page([{ record_id: "s", fields: { store_id: t("A"), collection_mode: "GBP_API", is_active: true } }]);
  const snaps = page([snap("1", "A", "2026-09-30", 500, 4.2), snap("2", "A", "2026-10-31", 535, 4.3), snap("3", "A", "2026-10-15", 520, 4.25)]);
  const reviews = page([daily("A", "2026-10-10", 35)]);
  const out = compute(stores, snaps, reviews, "2026-10", NOW);
  const row = out.rows[0];
  assert.equal(row.start_total, 500);
  assert.equal(row.end_total, 535, "latest snapshot in month wins");
  assert.equal(row.net_growth, 35);
  assert.equal(row.growth_rate, 0.07);
  assert.equal(row.new_reviews_by_date, 35);
  assert.equal(row.rating_delta, 0.1);
  assert.equal(row.data_quality, "COMPLETE");
  assert.equal(row.anomaly_note, "");
  assert.equal(out.summary.coverage, 1);
});

test("PARTIAL when no previous snapshot; MISSING when none this month", () => {
  const storeA = { store_id: "A", collection_mode: "GBP_API" };
  const snaps = [{ store_id: "A", observed_date: Date.parse("2026-10-31T02:00:00Z"), review_total: 100, average_rating: 4, source: "GOOGLE_API", capture_status: "OK" }];
  const partial = computeStoreMetrics(storeA, snaps, 12, "2026-10", NOW);
  assert.equal(partial.data_quality, "PARTIAL");
  assert.equal(partial.net_growth, null);
  assert.equal(partial.growth_rate, null);
  const missing = computeStoreMetrics(storeA, [], null, "2026-10", NOW);
  assert.equal(missing.data_quality, "MISSING");
  assert.equal(missing.end_total, null);
});

test("anomaly notes: negative growth, mismatch, non-strict month end, zero base", () => {
  const storeA = { store_id: "A", collection_mode: "GBP_API" };
  const snaps = [
    { store_id: "A", observed_date: Date.parse("2026-09-20T02:00:00Z"), review_total: 0, average_rating: null, source: "GOOGLE_API", capture_status: "OK" },
    { store_id: "A", observed_date: Date.parse("2026-10-31T02:00:00Z"), review_total: 90, average_rating: 4, source: "GOOGLE_API", capture_status: "OK" },
  ];
  const row = computeStoreMetrics(storeA, snaps, 5, "2026-10", NOW);
  assert.equal(row.growth_rate, null, "no division by zero");
  assert.match(row.anomaly_note, /非严格月末：上月快照日期 2026-09-20/);
  assert.match(row.anomaly_note, /不一致/);
  const neg = computeStoreMetrics(storeA, [
    { store_id: "A", observed_date: Date.parse("2026-09-30T02:00:00Z"), review_total: 100, average_rating: 4, source: "MANUAL", capture_status: "OK" },
    { store_id: "A", observed_date: Date.parse("2026-10-31T02:00:00Z"), review_total: 95, average_rating: 4, source: "MANUAL", capture_status: "NEED_REVIEW" },
  ], null, "2026-10", NOW);
  assert.equal(neg.data_quality, "MANUAL");
  assert.match(neg.anomaly_note, /累计数下降 -5/);
  assert.match(neg.anomaly_note, /待总部核对/);
});

test("countNewReviewsByStore sums daily rows inside the Paris month", () => {
  const row = (store, iso, total) => ({ store_id: store, review_date: Date.parse(iso), total_count: total });
  const counts = countNewReviewsByStore([
    row("A", "2026-09-30T22:00:00Z", 2), // Oct 1 00:00 Paris → in October
    row("A", "2026-10-14T22:00:00Z", 3), // Oct 15 → in October
    row("A", "2026-09-29T22:00:00Z", 9), // Sep 30 → September
    row("B", "2026-10-30T23:00:00Z", 4), // Oct 31 00:00 Paris (CET) → in October
  ], "2026-10");
  assert.equal(counts.get("A"), 5);
  assert.equal(counts.get("B"), 4);
});

test("SCRAPER stores get by-date counts but are flagged as approximate", () => {
  const stores = page([{ record_id: "s", fields: { store_id: t("A"), collection_mode: "SCRAPER", is_active: true } }]);
  const snaps = page([snap("1", "A", "2026-09-30", 100, 4), snap("2", "A", "2026-10-31", 110, 4, "SCRAPER", "NEED_REVIEW")]);
  const reviews = page([daily("A", "2026-10-20", 3)]);
  const row = compute(stores, snaps, reviews, "2026-10", NOW).rows[0];
  assert.equal(row.new_reviews_by_date, 3);
  assert.match(row.anomaly_note, /近似值/);
  assert.match(row.anomaly_note, /待总部核对/);
});

test("monthsBetween lists every month inclusive, across a year boundary", async () => {
  const { monthsBetween } = await import("../src/nodes/compute-monthly-metrics.js");
  assert.deepEqual(monthsBetween("2026-01", "2026-03"), ["2026-01", "2026-02", "2026-03"]);
  assert.deepEqual(monthsBetween("2025-11", "2026-02"), ["2025-11", "2025-12", "2026-01", "2026-02"]);
  assert.deepEqual(monthsBetween("2026-05", "2026-05"), ["2026-05"]);
});

test("computeMonthRows growth comes from consecutive snapshots of the same store", async () => {
  const { computeMonthRows } = await import("../src/nodes/compute-monthly-metrics.js");
  const snap = (id, date, total) => ({ store_id: id, observed_date: Date.parse(date), review_total: total, average_rating: 4.8, source: "MANUAL", capture_status: "OK" });
  const rows = computeMonthRows(
    [{ store_id: "A", collection_mode: "MANUAL" }],
    [snap("A", "2026-09-25T10:00:00Z", 100), snap("A", "2026-10-25T10:00:00Z", 130)],
    [], "2026-10", Date.now(), 0);
  assert.equal(rows[0].net_growth, 30);
  assert.equal(rows[0].growth_rate, 0.3);
});

test("manually reassigned reviews move between stores' by-date counts, with a note, without touching snapshot growth", () => {
  const stores = page([
    { record_id: "s1", fields: { store_id: t("ZHAO-003"), collection_mode: "GBP_API", is_active: true } },
    { record_id: "s2", fields: { store_id: t("ZHAO-004"), collection_mode: "GBP_API", is_active: true } },
  ]);
  const snaps = page([
    snap("1", "ZHAO-003", "2026-09-30", 500, 4.2), snap("2", "ZHAO-003", "2026-10-31", 539, 4.3),
    snap("3", "ZHAO-004", "2026-09-30", 100, 4.2), snap("4", "ZHAO-004", "2026-10-31", 109, 4.3),
  ]);
  const reviews = page([daily("ZHAO-003", "2026-10-10", 39), daily("ZHAO-004", "2026-10-10", 9)]);
  const moved = [{ review_key: "ZHAO-003:a", store_id: "ZHAO-004", rating: 1 }, { review_key: "ZHAO-003:b", store_id: "ZHAO-004", rating: 2 }];
  const out = compute(stores, snaps, reviews, "2026-10", NOW, 0, moved);
  const by = Object.fromEntries(out.rows.map((r) => [r.store_id, r]));
  assert.equal(by["ZHAO-003"].new_reviews_by_date, 37);
  assert.equal(by["ZHAO-004"].new_reviews_by_date, 11);
  assert.equal(by["ZHAO-003"].net_growth, 39, "Google's own cumulative growth is not edited");
  assert.equal(by["ZHAO-004"].net_growth, 9);
  assert.match(by["ZHAO-004"].anomaly_note, /人工改归属 \+2/);
  assert.match(by["ZHAO-003"].anomaly_note, /人工改归属 -2/);
  assert.ok(!/不一致/.test(by["ZHAO-004"].anomaly_note), "net growth is compared with Google's own count, not the adjusted one");
});
