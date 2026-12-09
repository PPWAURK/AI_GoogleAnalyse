import { test } from "node:test";
import assert from "node:assert/strict";
import { MIGRATION_TABLES, toZhaoRecords, uniqueKeyCount } from "../src/lib/zhao-migration.js";

const spec = (name) => MIGRATION_TABLES.find((t) => t.table === name);

test("migration keeps whitelisted, non-empty fields and drops people and formulas", () => {
  const { records, skipped } = toZhaoRecords(spec("store_scorecard"), [
    { record_id: "rec1", score_key: "ZHAO-001:2026-11", store_id: "ZHAO-001", case_count: 3, case_score: 1.5, total_score: 2, score_note: "", new_reviews: 0 },
    { record_id: "rec2", store_id: "ZHAO-002" },
  ]);
  assert.deepEqual(records, [{ fields: { score_key: "ZHAO-001:2026-11", store_id: "ZHAO-001", case_count: 3, new_reviews: 0 } }]);
  assert.equal(skipped, 1);
});

test("stores lose their Lark person fields, reviews keep multi-selects", () => {
  const [store] = toZhaoRecords(spec("stores"), [{ store_id: "ZHAO-001", manager: ["Alice"], is_active: true }]).records;
  assert.deepEqual(store.fields, { store_id: "ZHAO-001", is_active: true });
  const [review] = toZhaoRecords(spec("review_records"), [{ review_key: "k", classification: ["SERVICE"], reviewer_categories: [] }]).records;
  assert.deepEqual(review.fields, { review_key: "k", classification: ["SERVICE"] });
});

test("duplicate business keys count once for the reconciliation", () => {
  const s = spec("review_daily");
  assert.equal(uniqueKeyCount(s, [{ fields: { daily_key: "a" } }, { fields: { daily_key: "a" } }, { fields: { daily_key: "b" } }]), 2);
});

test("every migrated table matches a pipeline table name", () => {
  assert.deepEqual(MIGRATION_TABLES.map((t) => t.table), ["stores", "review_records", "review_daily", "snapshots", "monthly_metrics", "store_scorecard", "ai_reports"]);
});
