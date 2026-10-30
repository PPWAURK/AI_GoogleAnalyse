import { test } from "node:test";
import assert from "node:assert/strict";
import { run as compute, computeStoreMetrics, countNewReviewsByStore } from "../src/nodes/compute-monthly-metrics.js";

const NOW = Date.parse("2026-11-01T05:00:00Z");
const t = (s) => [{ type: "text", text: s }];
const page = (items) => [{ json: { code: 0, data: { items } } }];
const snap = (id, store, date, total, avg, source = "GOOGLE_API", status = "OK") => ({
  record_id: id,
  fields: { snapshot_key: t(`${store}:${date}`), store_id: t(store), observed_date: Date.parse(`${date}T02:00:00Z`), review_total: total, average_rating: avg, source, capture_status: status },
});

test("COMPLETE month with matching net growth and by-date count", () => {
  const stores = page([{ record_id: "s", fields: { store_id: t("A"), collection_mode: "GBP_API", is_active: true } }]);
  const snaps = page([snap("1", "A", "2026-09-30", 500, 4.2), snap("2", "A", "2026-10-31", 535, 4.3), snap("3", "A", "2026-10-15", 520, 4.25)]);
  const reviews = page(Array.from({ length: 35 }, (_, i) => ({ record_id: `r${i}`, fields: { store_id: t("A"), created_at: Date.parse("2026-10-10T12:00:00Z") + i } })));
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

test("countNewReviewsByStore uses Paris month boundaries", () => {
  const counts = countNewReviewsByStore([
    { store_id: "A", created_at: Date.parse("2026-09-30T22:30:00Z") }, // Oct 1 00:30 Paris → in October
    { store_id: "A", created_at: Date.parse("2026-09-30T21:30:00Z") }, // Sep 30 23:30 Paris → September
    { store_id: "B", created_at: Date.parse("2026-10-31T22:30:00Z") }, // Oct 31 23:30 Paris (CET) → October
  ], "2026-10");
  assert.equal(counts.get("A"), 1);
  assert.equal(counts.get("B"), 1);
});

test("SCRAPER stores get by-date counts but are flagged as approximate", () => {
  const stores = page([{ record_id: "s", fields: { store_id: t("A"), collection_mode: "SCRAPER", is_active: true } }]);
  const snaps = page([snap("1", "A", "2026-09-30", 100, 4), snap("2", "A", "2026-10-31", 110, 4, "SCRAPER", "NEED_REVIEW")]);
  const reviews = page(Array.from({ length: 3 }, (_, i) => ({ record_id: `r${i}`, fields: { store_id: t("A"), created_at: Date.parse("2026-10-20T12:00:00Z") + i } })));
  const row = compute(stores, snaps, reviews, "2026-10", NOW).rows[0];
  assert.equal(row.new_reviews_by_date, 3);
  assert.match(row.anomaly_note, /近似值/);
  assert.match(row.anomaly_note, /待总部核对/);
});
