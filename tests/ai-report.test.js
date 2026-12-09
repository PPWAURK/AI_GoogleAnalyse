import { test } from "node:test";
import assert from "node:assert/strict";
import { buildReportInput, buildFacts, buildReportPrompt, parseReport, toReportRow, generateReport, buildRecap, buildNegativeReviews } from "../src/nodes/ai-report.js";

const store = { store_id: "ZHAO-009", store_name: "La Taverne de Zhao - Bastille" };
const metrics = { month_key: "ZHAO-009:2026-10", net_growth: 39, start_total: 2888, end_total: 2927, data_quality: "MANUAL" };
const prev = { net_growth: 28 };
const score = { new_reviews: 39, negative_count: 4, negative_rate: 0.1026, review_penalty: -3 };
const reviews = [
  { google_review_id: "g1", rating: 2, review_text: "Pâtes pas cuites", classification: ["QUALITE"], ai_reason: "面条未熟" },
  { google_review_id: "g2", rating: 1, review_text: "Service très long", classification: ["SERVICE", "AMBIANCE"], ai_reason: "慢且吵" },
  { google_review_id: "g3", rating: 3, review_text: "", classification: ["INDISPONIBLE"], ai_reason: "无评论内容，仅评分" },
];

test("buildReportInput labels reviews R1..Rn and never exposes store names or Google ids", () => {
  const input = buildReportInput(store, "2026-10", { metrics, prev, score, reviews });
  assert.deepEqual(input.reviews.map((r) => r.ref), ["R1", "R2", "R3"]);
  const text = JSON.stringify(input);
  assert.ok(!text.includes("g1") && !text.includes("Bastille") && !text.includes("ZHAO-009"));
  assert.equal(input.metrics.net_growth, 39);
  assert.equal(input.scorecard.negative_count, 4);
});

test("buildFacts states numbers computed in code, including category counts and the month-over-month change", () => {
  const facts = buildFacts("2026-10", { metrics, prev, score, reviews });
  assert.ok(facts.some((f) => f.includes("净增长 39") && f.includes("上月 28")));
  assert.ok(facts.some((f) => f.includes("差评 4 条") && f.includes("10.3%")));
  assert.ok(facts.some((f) => f.includes("QUALITE 1") && f.includes("SERVICE 1") && f.includes("INDISPONIBLE 1")));
});

test("buildFacts does not invent numbers when metrics are missing", () => {
  const facts = buildFacts("2026-10", { metrics: null, prev: null, score: null, reviews: [] });
  assert.ok(facts.every((f) => !/\d{2,}/.test(f.replace("2026-10", ""))), JSON.stringify(facts));
  assert.ok(facts.some((f) => f.includes("缺少")));
});

test("the prompt forbids inventing facts and separates facts from hypotheses", () => {
  const { system } = buildReportPrompt(buildReportInput(store, "2026-10", { metrics, prev, score, reviews }));
  assert.match(system, /不得编造/);
  assert.match(system, /假设/);
});

test("parseReport keeps known refs only, forces hypotheses to UNVERIFIED and validates confidence", () => {
  const text = JSON.stringify({
    summary: "本月差评集中在出品。",
    negative_topics: [{ topic: "面条没熟", refs: ["R1", "R9"] }],
    hypotheses: [{ claim: "后厨出餐不稳定", needed_evidence: "厨房排班", status: "VERIFIED" }],
    recommendations: [{ action: "检查面条煮制时间", owner: "厨房", refs: ["R1"] }],
    confidence: "HIGH",
  });
  const r = parseReport(text, ["R1", "R2", "R3"]);
  assert.deepEqual(r.negative_topics[0].refs, ["R1"]);
  assert.equal(r.hypotheses[0].status, "UNVERIFIED");
  assert.equal(r.confidence, "HIGH");
  assert.deepEqual(r.evidence_refs, ["R1"]);
});

test("parseReport rejects a reply without the required summary", () => {
  assert.throws(() => parseReport('{"negative_topics":[]}', ["R1"]), /summary/);
  assert.throws(() => parseReport("nope", ["R1"]), /JSON/);
});

test("toReportRow writes a REVIEW-status row keyed by store and month, with evidence mapped to real records", () => {
  const input = buildReportInput(store, "2026-10", { metrics, prev, score, reviews });
  const report = parseReport(JSON.stringify({
    summary: "s", negative_topics: [{ topic: "面条没熟", refs: ["R1"] }],
    hypotheses: [{ claim: "c", needed_evidence: "e" }], recommendations: [{ action: "a", owner: "店长", refs: ["R2"] }], confidence: "MEDIUM",
  }), ["R1", "R2", "R3"]);
  const row = toReportRow(store, "2026-10", report, buildFacts("2026-10", { metrics, prev, score, reviews }), reviews, 123);
  assert.equal(row.report_key, "ZHAO-009:2026-10");
  assert.equal(row.status, "REVIEW");
  assert.equal(row.confidence, "MEDIUM");
  assert.match(row.hypotheses, /待验证.*c.*e/);
  assert.match(row.recommendations, /\[店长\] a/);
  assert.match(row.evidence_refs, /Review_Records:g1/);
  assert.match(row.evidence_refs, /Monthly_Metrics:ZHAO-009:2026-10/);
});

test("generateReport skips the model when a store had no negative reviews", async () => {
  let called = false;
  const row = await generateReport(store, "2026-10", { metrics, prev, score: { ...score, negative_count: 0 }, reviews: [] }, async () => { called = true; return ""; }, 1);
  assert.equal(called, false);
  assert.match(row.summary, /无差评/);
  assert.equal(row.status, "REVIEW");
});

test("generateReport forces LOW confidence when fewer than three negative reviews back the analysis", async () => {
  const callModel = async () => JSON.stringify({ summary: "s", negative_topics: [], hypotheses: [], recommendations: [], confidence: "HIGH" });
  const row = await generateReport(store, "2026-10", { metrics, prev, score, reviews: reviews.slice(0, 2) }, callModel, 1);
  assert.equal(row.confidence, "LOW");
  assert.match(row.verified_facts, /样本/);
});

test("the prompt asks for Simplified Chinese and says star-only reviews are not a system fault", () => {
  const { system } = buildReportPrompt(buildReportInput(store, "2026-10", { metrics, prev, score, reviews }));
  assert.match(system, /简体中文/);
  assert.match(system, /只有星级没有文字是 Google 的正常现象/);
});

test("toReportRow carries the short store name so report cards are readable", () => {
  const empty = { summary: "x", negative_topics: [], hypotheses: [], recommendations: [], confidence: "LOW", evidence_refs: [] };
  assert.equal(toReportRow(store, "2026-10", empty, [], []).store_name, "Bastille");
});

test("buildRecap gives a short, scannable card text: counts, top issues, first action", () => {
  const report = { negative_topics: [{ topic: "服务态度差", refs: [] }, { topic: "菜品质量问题", refs: [] }], recommendations: [{ owner: "前厅", action: "组织一次服务礼仪与沟通技巧专项培训并建立服务投诉快速响应机制" }] };
  const recap = buildRecap({ new_reviews: 17, negative_count: 2, negative_rate: 0.1176 }, report);
  assert.match(recap, /^🔴 17 条新评论 · 2 条差评（11\.8%）/);
  assert.match(recap, /主要问题：服务态度差、菜品质量问题/);
  assert.match(recap, /建议：\[前厅\] 组织一次服务礼仪.*…$/m);
});

test("buildRecap says plainly when there is no negative review", () => {
  assert.equal(buildRecap({ new_reviews: 22, negative_count: 0, negative_rate: 0 }, { negative_topics: [], recommendations: [] }), "🟢 22 条新评论 · 无差评");
});

test("buildRecap marks a low rate yellow and survives missing scorecard data", () => {
  assert.match(buildRecap({ new_reviews: 22, negative_count: 1, negative_rate: 0.0455 }, { negative_topics: [], recommendations: [] }), /^🟡/);
  assert.equal(buildRecap(null, { negative_topics: [], recommendations: [] }), "本月暂无评分数据");
});

test("generateReport rows carry the recap", async () => {
  const row = await generateReport(store, "2026-10", { metrics, prev, score: { ...score, negative_count: 0 }, reviews: [] }, async () => "", 1);
  assert.match(row.recap, /39 条新评论 · 无差评/);
});

test("buildNegativeReviews lists every negative with date, stars, categories, AI reason and the original text", () => {
  const list = buildNegativeReviews([
    { rating: 2, created_at: Date.parse("2026-10-17T10:00:00Z"), review_text: "Pâtes  pas\ncuites", classification: ["QUALITE"], ai_reason: "面条未熟" },
    { rating: 3, created_at: Date.parse("2026-10-20T10:00:00Z"), review_text: "", classification: ["INDISPONIBLE"], ai_reason: "无评论内容，仅评分" },
  ]);
  assert.equal(list, "1. 2026-10-17 · 2星 · QUALITE\n总结：面条未熟\n原文：Pâtes pas cuites\n\n2. 2026-10-20 · 3星 · INDISPONIBLE\n总结：无评论内容，仅评分\n原文：（无文字）");
});

test("buildNegativeReviews truncates very long originals and is empty with no reviews", () => {
  assert.equal(buildNegativeReviews([]), "");
  assert.match(buildNegativeReviews([{ rating: 1, created_at: Date.parse("2026-10-01T10:00:00Z"), review_text: "x".repeat(2000), classification: [] }]), /原文：x{800}…$/);
});

test("generateReport rows carry the negative reviews", async () => {
  const row = await generateReport(store, "2026-10", { metrics, prev, score: { ...score, negative_count: 0 }, reviews: [] }, async () => "", 1);
  assert.equal(row.negative_reviews, "");
});
