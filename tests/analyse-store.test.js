import { test } from "node:test";
import assert from "node:assert/strict";
import { analyseStore } from "../src/nodes/analyse-store.js";

const store = { store_id: "ZHAO-009", store_name: "La Taverne de Zhao - Bastille" };
const TABLES = { reviews: "tR", metrics: "tM", scorecard: "tS", reports: "tA" };
const oct = (d) => Date.parse(`2026-10-${d}T12:00:00Z`);

function fakeLark(data) {
  const writes = { updates: [], creates: [] };
  return {
    writes,
    search: async (table) => data[table] ?? [],
    batchUpdate: async (table, recs) => { writes.updates.push([table, recs]); return recs.length; },
    batchCreate: async (table, recs) => { writes.creates.push([table, recs]); return recs.length; },
  };
}

const review = (id, extra = {}) => ({ record_id: `rec_${id}`, review_key: `ZHAO-009:${id}`, google_review_id: id, store_id: "ZHAO-009", rating: 2, created_at: oct(10), review_text: "Pâtes pas cuites", ...extra });

const modelReply = (items) => async ({ system, user }) => {
  if (system.includes("月度差评分析")) return JSON.stringify({ summary: "本月差评集中在出品。", negative_topics: [{ topic: "面条没熟", refs: ["R1"] }], hypotheses: [], recommendations: [{ action: "自检", owner: "厨房", refs: ["R1"] }], confidence: "LOW" });
  return JSON.stringify(JSON.parse(user).map(({ id }) => ({ id, categories: items[id] ?? ["QUALITE"], reason: "r" })));
};

test("classifies the month's unclassified reviews, writes them back, then writes a REVIEW report", async () => {
  const lark = fakeLark({
    tR: [review("g1"), review("g2", { review_text: "", rating: 3 }), review("old", { created_at: Date.parse("2026-09-05T12:00:00Z") }), { ...review("other"), store_id: "ZHAO-001" }],
    tM: [{ month_key: "ZHAO-009:2026-10", net_growth: 39, start_total: 100, end_total: 139 }],
    tS: [{ score_key: "ZHAO-009:2026-10", new_reviews: 35, negative_count: 2, negative_rate: 0.057 }],
    tA: [],
  });
  const out = await analyseStore({ store, month: "2026-10", lark, tables: TABLES, callModel: modelReply({}) });
  const classified = lark.writes.updates.find(([t]) => t === "tR")[1];
  assert.deepEqual(classified.map((r) => r.record_id).sort(), ["rec_g1", "rec_g2"], "only this store's reviews in the month");
  assert.deepEqual(classified.find((r) => r.record_id === "rec_g2").fields.classification, ["INDISPONIBLE"], "star-only review needs no model");
  const g1 = classified.find((r) => r.record_id === "rec_g1").fields;
  assert.equal(g1.QUALITE, 1, "per-reason number columns are written for pivot tables");
  assert.equal(g1.SERVICE, 0);
  const [, created] = lark.writes.creates.find(([t]) => t === "tA");
  assert.equal(created[0].fields.report_key, "ZHAO-009:2026-10");
  assert.equal(created[0].fields.status, "REVIEW");
  assert.equal(created[0].fields.cycle_label, "2026/10/01-2026/10/31", "report rows carry the cycle label for the slicer");
  assert.match(created[0].fields.verified_facts, /QUALITE 1/);
  assert.deepEqual({ classified: out.classified, report: out.report }, { classified: 2, report: "created" });
});

test("an approved report is left untouched but classification still runs", async () => {
  const lark = fakeLark({ tR: [review("g1")], tM: [], tS: [], tA: [{ record_id: "recA", report_key: "ZHAO-009:2026-10", status: "APPROVED" }] });
  const out = await analyseStore({ store, month: "2026-10", lark, tables: TABLES, callModel: modelReply({}) });
  assert.equal(out.report, "skipped");
  assert.ok(!lark.writes.updates.some(([t]) => t === "tA") && !lark.writes.creates.some(([t]) => t === "tA"));
  assert.equal(out.classified, 1);
});

test("an existing draft report is updated in place", async () => {
  const lark = fakeLark({ tR: [review("g1", { classification: ["QUALITE"] })], tM: [], tS: [], tA: [{ record_id: "recA", report_key: "ZHAO-009:2026-10", status: "REVIEW" }] });
  const out = await analyseStore({ store, month: "2026-10", lark, tables: TABLES, callModel: modelReply({}) });
  assert.equal(out.report, "updated");
  assert.equal(out.classified, 0, "already classified reviews are not sent again");
  assert.equal(lark.writes.updates.find(([t]) => t === "tA")[1][0].record_id, "recA");
});

test("a model failure is reported for the store instead of throwing, so the loop can continue", async () => {
  const lark = fakeLark({ tR: [review("g1")], tM: [], tS: [], tA: [] });
  const out = await analyseStore({ store, month: "2026-10", lark, tables: TABLES, callModel: async () => { throw new Error("OpenRouter 429: busy"); } });
  assert.equal(out.report, "failed");
  assert.match(out.error, /429/);
});

test("a store without negative reviews gets a no-negatives report without calling the model", async () => {
  let called = false;
  const lark = fakeLark({ tR: [], tM: [], tS: [], tA: [] });
  const out = await analyseStore({ store, month: "2026-10", lark, tables: TABLES, callModel: async () => { called = true; return ""; } });
  assert.equal(called, false);
  assert.equal(out.report, "created");
});

test("with a 25th cutoff the month is the 25th-to-25th cycle, not the calendar month", async () => {
  const lark = fakeLark({
    tR: [review("in", { created_at: oct(26) }), review("early", { created_at: oct(10) }), review("next", { created_at: Date.parse("2026-11-20T12:00:00Z") }), review("after", { created_at: Date.parse("2026-11-26T12:00:00Z") })],
    tM: [], tS: [], tA: [],
  });
  await analyseStore({ store, month: "2026-10", cutoffDay: 25, lark, tables: TABLES, callModel: modelReply({}) });
  const classified = lark.writes.updates.find(([t]) => t === "tR")[1];
  assert.deepEqual(classified.map((r) => r.record_id).sort(), ["rec_in", "rec_next"]);
});

test("with a 25th cutoff the report is labelled with the 25th-to-25th range", async () => {
  const lark = fakeLark({ tR: [review("in", { created_at: oct(26) })], tM: [], tS: [], tA: [] });
  await analyseStore({ store, month: "2026-10", cutoffDay: 25, lark, tables: TABLES, callModel: modelReply({}) });
  assert.equal(lark.writes.creates.find(([t]) => t === "tA")[1][0].fields.cycle_label, "2026/10/25-2026/11/25");
});
