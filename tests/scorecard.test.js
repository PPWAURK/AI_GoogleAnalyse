import { test } from "node:test";
import assert from "node:assert/strict";
import { reassignmentAdjustments } from "../src/lib/reassign.js";
import { negativePenalty, completionFields, computeScorecard, run } from "../src/nodes/compute-scorecard.js";

const NOW = Date.parse("2026-11-25T05:00:00Z");
const t = (s) => [{ type: "text", text: s }];
const page = (items) => [{ json: { code: 0, data: { items } } }];
const CYCLE_START = Date.parse("2026-10-24T22:00:00Z");

// 每日计数行：整个周期的数量合并成一天，足以验证评分规则
const reviews = (store, [total, negatives]) => [{ store_id: store, review_date: CYCLE_START, total_count: total, negative_count: negatives }];
const ratingsWith = (total, negatives) => [total, negatives];

test("negativePenalty tiers: 0 / <5% / 5-15% / >=15%", () => {
  assert.equal(negativePenalty(0), 0);
  assert.equal(negativePenalty(null), 0);
  assert.equal(negativePenalty(0.0174), -1);
  assert.equal(negativePenalty(0.0499), -1);
  assert.equal(negativePenalty(0.05), -3);
  assert.equal(negativePenalty(0.1499), -3);
  assert.equal(negativePenalty(0.15), -5);
  assert.equal(negativePenalty(0.4), -5);
});

// 以下用例来自 P2 截图中的真实数据
test("matches the P2 sheet: Parly 2 (345 reviews, 6 negative) → -1", () => {
  const row = computeScorecard({ store_id: "parly2", monthly_review_target: 40 }, reviews("parly2", ratingsWith(345, 6)), "2026-10", NOW);
  assert.equal(row.new_reviews, 345);
  assert.equal(row.negative_count, 6);
  assert.equal(row.review_penalty, -1);
  assert.equal(row.target_bonus, 0, "negatives block the bonus");
  assert.equal(row.google_score, -1);
});

test("matches the P2 sheet: GB 1/17 → -3, Levallois 2/18 → -3, Bastille 4/39 → -3", () => {
  for (const [id, total, neg, target] of [["gb", 17, 1, 40], ["levallois", 18, 2, 30], ["bastille", 39, 4, 30]]) {
    const row = computeScorecard({ store_id: id, monthly_review_target: target }, reviews(id, ratingsWith(total, neg)), "2026-10", NOW);
    assert.equal(row.review_penalty, -3, id);
  }
});

test("matches the P2 sheet: ST Boniface 43 reviews, 0 negative, target 30 → +2", () => {
  const row = computeScorecard({ store_id: "stb", monthly_review_target: 30 }, reviews("stb", ratingsWith(43, 0)), "2026-10", NOW);
  assert.equal(row.negative_rate, 0);
  assert.equal(row.review_penalty, 0);
  assert.equal(row.target_bonus, 2);
  assert.equal(row.google_score, 2);
});

test("matches the P2 sheet: Opera 15 reviews, 0 negative, target 40 → no bonus", () => {
  const row = computeScorecard({ store_id: "opera", monthly_review_target: 40 }, reviews("opera", ratingsWith(15, 0)), "2026-10", NOW);
  assert.equal(row.target_bonus, 0);
  assert.equal(row.google_score, 0);
});

test("negative rate is negatives divided by all reviews in the cycle", () => {
  const row = computeScorecard({ store_id: "x", monthly_review_target: 10 }, reviews("x", [4, 1]), "2026-10", NOW);
  assert.equal(row.negative_count, 1);
  assert.equal(row.negative_rate, 0.25);
});

test("daily rows of several days are summed", () => {
  const days = [
    { store_id: "x", review_date: CYCLE_START, total_count: 6, negative_count: 1 },
    { store_id: "x", review_date: CYCLE_START + 86400000, total_count: 4, negative_count: 0 },
  ];
  const row = computeScorecard({ store_id: "x", monthly_review_target: 10 }, days, "2026-10", NOW);
  assert.equal(row.new_reviews, 10);
  assert.equal(row.negative_count, 1);
});

test("no reviews → null rate, no penalty, no bonus, and no division by zero", () => {
  const row = computeScorecard({ store_id: "x", monthly_review_target: 10 }, [], "2026-10", NOW);
  assert.equal(row.new_reviews, 0);
  assert.equal(row.negative_rate, null);
  assert.equal(row.google_score, 0);
});

test("missing target → no bonus and a note, penalty still applies", () => {
  const row = computeScorecard({ store_id: "x" }, reviews("x", ratingsWith(20, 0)), "2026-10", NOW);
  assert.equal(row.review_target, null);
  assert.equal(row.target_bonus, 0);
  assert.match(row.score_note, /未设置评论数要求/);
});

test("run reads Lark pages, ignores days outside the cycle and inactive stores", () => {
  const stores = page([
    { record_id: "1", fields: { store_id: t("A"), is_active: true, monthly_review_target: 5, collection_mode: "GBP_API" } },
    { record_id: "2", fields: { store_id: t("B"), is_active: false, monthly_review_target: 5 } },
    { record_id: "3", fields: { store_id: t("C"), monthly_review_target: 5 } }, // Lark 不会返回未勾选的复选框
  ]);
  const dayRow = (id, total, negative, ms) => ({ record_id: id, fields: { store_id: t("A"), review_date: ms, total_count: total, negative_count: negative } });
  const out = run(stores, page([
    dayRow("d1", 4, 0, CYCLE_START),
    dayRow("d2", 2, 0, CYCLE_START + 86400000),
    dayRow("old", 9, 9, CYCLE_START - 86400000),
  ]), "2026-10", 25, NOW);
  assert.deepEqual(out.rows.map((r) => r.store_id), ["A"], "unchecked checkbox means inactive");
  assert.equal(out.rows[0].score_key, "A:2026-10");
  assert.equal(out.rows[0].new_reviews, 6);
  assert.equal(out.rows[0].negative_count, 0);
  assert.equal(out.rows[0].target_bonus, 2);
});

test("store_name drops the brand prefix so chart labels stay short", () => {
  const row = computeScorecard({ store_id: "x", store_name: "La Taverne de Zhao - Grands Boulevards" }, [], "2026-10", NOW);
  assert.equal(row.store_name, "Grands Boulevards");
});

test("missing store_name falls back to store_id", () => {
  const row = computeScorecard({ store_id: "x" }, [], "2026-10", NOW);
  assert.equal(row.store_name, "x");
});

test("completionFields splits the rate into one colour band per column", () => {
  assert.deepEqual(completionFields(345, 40), { completion_rate: 8.625, completion_met: 8.625, completion_mid: null, completion_low: null });
  assert.deepEqual(completionFields(40, 40), { completion_rate: 1, completion_met: 1, completion_mid: null, completion_low: null });
  assert.deepEqual(completionFields(26, 30), { completion_rate: 0.8667, completion_met: null, completion_mid: 0.8667, completion_low: null });
  assert.deepEqual(completionFields(12, 20), { completion_rate: 0.6, completion_met: null, completion_mid: 0.6, completion_low: null });
  assert.deepEqual(completionFields(11, 30), { completion_rate: 0.3667, completion_met: null, completion_mid: null, completion_low: 0.3667 });
});

test("completionFields is empty when no target is set", () => {
  assert.deepEqual(completionFields(10, null), { completion_rate: null, completion_met: null, completion_mid: null, completion_low: null });
  assert.deepEqual(completionFields(10, 0), { completion_rate: null, completion_met: null, completion_mid: null, completion_low: null });
});

test("computeScorecard carries the completion columns", () => {
  const row = computeScorecard({ store_id: "x", monthly_review_target: 30 }, reviews("x", ratingsWith(11, 0)), "2026-10", NOW);
  assert.equal(row.completion_low, 0.3667);
  assert.equal(row.completion_met, null);
});

test("run labels every row with its cycle's date range", () => {
  const stores = page([{ record_id: "1", fields: { store_id: t("A"), is_active: true, monthly_review_target: 10 } }]);
  const out = run(stores, page([]), "2026-10", 25, NOW);
  assert.equal(out.rows[0].cycle_label, "2026/10/25-2026/11/25");
});

test("reassignmentAdjustments moves a manually reassigned review from its key store to its current store", () => {
  const rows = [
    { review_key: "ZHAO-003:g1", store_id: "ZHAO-004", rating: 2 }, // 差评，003 → 004
    { review_key: "ZHAO-003:g2", store_id: "ZHAO-004", rating: 5 }, // 好评，003 → 004
    { review_key: "ZHAO-003:g3", store_id: "ZHAO-003", rating: 1 }, // 没改过
    { review_key: "", store_id: "ZHAO-004", rating: 1 }, // 无 key，忽略
  ];
  assert.deepEqual(reassignmentAdjustments(rows), {
    "ZHAO-003": { total: -2, negative: -1 },
    "ZHAO-004": { total: 2, negative: 1 },
  });
  assert.deepEqual(reassignmentAdjustments([]), {});
});

test("run applies reassigned reviews to both stores' counts, rate and penalty", () => {
  const stores = page([
    { record_id: "1", fields: { store_id: t("ZHAO-003"), is_active: true, monthly_review_target: 20 } },
    { record_id: "2", fields: { store_id: t("ZHAO-004"), is_active: true, monthly_review_target: 40 } },
  ]);
  const day = (id, store, total, negative) => ({ record_id: id, fields: { store_id: t(store), review_date: CYCLE_START, total_count: total, negative_count: negative } });
  const moved = [
    { review_key: "ZHAO-003:a", store_id: "ZHAO-004", rating: 1 },
    { review_key: "ZHAO-003:b", store_id: "ZHAO-004", rating: 3 },
  ];
  const out = run(stores, page([day("d1", "ZHAO-003", 39, 7), day("d2", "ZHAO-004", 9, 0)]), "2026-10", 25, NOW, moved);
  const by = Object.fromEntries(out.rows.map((r) => [r.store_id, r]));
  assert.deepEqual([by["ZHAO-003"].new_reviews, by["ZHAO-003"].negative_count], [37, 5]);
  assert.deepEqual([by["ZHAO-004"].new_reviews, by["ZHAO-004"].negative_count], [11, 2]);
  assert.equal(by["ZHAO-004"].negative_rate, 0.1818);
  assert.equal(by["ZHAO-004"].review_penalty, -5);
});
