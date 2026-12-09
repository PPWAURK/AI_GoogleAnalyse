import { test } from "node:test";
import assert from "node:assert/strict";
import { buildWorkflowC } from "../scripts/workflow-c.mjs";

const ZHAO_ENV = { ZHAO_API_URL: "https://zhao.test/api", REVIEWS_PIPELINE_TOKEN: "pt" };
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const wf = buildWorkflowC().toJSON();
const codeOf = (name) => wf.nodes.find((n) => n.name === name).parameters.jsCode;
const t = (s) => [{ type: "text", text: s }];

test("workflow C runs on the 26th (after the 25th cycle ends) and ends with the scorecard before notifying", () => {
  const trigger = wf.nodes.find((n) => n.type.endsWith("scheduleTrigger"));
  assert.equal(trigger.parameters.rule.interval[0].expression, "0 6 26 * *");
  const order = [];
  let cur = trigger.name;
  while (wf.connections[cur]) {
    cur = wf.connections[cur].main[0][0].node;
    order.push(cur);
  }
  assert.deepEqual(order.slice(-5), ["Upsert Metrics", "Compute Scorecard", "Upsert Scorecard", "Monthly Run?", "Notify Lark"]);
});

test("Resolve Month builds the Oct 25 → Nov 25 review window and the shifted snapshot window", async () => {
  const cfg = { cutoffDay: 25, targetMonth: "2026-10" };
  const fn = new AsyncFunction("$input", "$", "$env", codeOf("Resolve Month"));
  const [out] = await fn({}, () => ({ first: () => ({ json: cfg }) }), {});
  const r = out.json;
  assert.equal(r.month, "2026-10");
  assert.equal(r.cutoffDay, 25);
  assert.equal(Number(r.revStartMs), Date.parse("2026-10-24T22:00:00Z"));
  assert.equal(Number(r.revEndMs), Date.parse("2026-11-24T23:00:00Z"));
  assert.equal(Number(r.snapStartMs), Date.parse("2026-09-25T22:00:00Z"), "Sep 26 00:00 Paris");
  assert.equal(Number(r.snapEndMs), Date.parse("2026-11-25T23:00:00Z"), "Nov 26 00:00 Paris");
});

test("Compute Scorecard scores stores from Lark pages", async () => {
  const stores = [{ json: { code: 0, data: { items: [
    { record_id: "1", fields: { store_id: t("stb"), is_active: true, monthly_review_target: 2 } },
  ] } } }];
  const mk = (i, total) => ({ json: { code: 0, data: { items: [
    { record_id: `d${i}`, fields: { store_id: t("stb"), review_date: Date.parse("2026-11-01T00:00:00+01:00") + i * 86400000, total_count: total, negative_count: 0 } },
  ] } } });
  const nodes = {
    "Resolve Month": { first: () => ({ json: { month: "2026-10", cutoffDay: 25 } }) },
    "Collect Stores": { first: () => ({ json: { pages: stores } }) },
    "Read Daily Counts In Cycle": { all: () => [mk(1, 1), mk(2, 1)] },
    Config: { first: () => ({ json: { larkApiBase: "https://x", larkAppToken: "app", reviewsTableId: "tblR" } }) },
    "Lark Token": { first: () => ({ json: { tenant_access_token: "tok" } }) },
  };
  const ctx = { helpers: { httpRequest: async () => ({ code: 0, data: { items: [], has_more: false } }) } };
  const fn = new AsyncFunction("$input", "$", "$env", codeOf("Compute Scorecard"));
  const [out] = await fn.call(ctx, {}, (name) => nodes[name], ZHAO_ENV);
  assert.equal(out.json.rows[0].score_key, "stb:2026-10");
  assert.equal(out.json.rows[0].target_bonus, 2);
  assert.equal(out.json.rows[0].google_score, 2);
});

test("Upsert Scorecard writes by score_key and never sends manager-owned fields", async () => {
  const calls = [];
  const nodes = {
    Config: { first: () => ({ json: { larkApiBase: "https://x", larkAppToken: "app", scorecardTableId: "tblS" } }) },
    "Lark Token": { first: () => ({ json: { tenant_access_token: "tok" } }) },
    "Upsert Metrics": { first: () => ({ json: { text: "metrics-text" } }) },
  };
  const row = { score_key: "stb:2026-10", store_id: "stb", month: "2026-10", review_target: 2, new_reviews: 2, negative_count: 0, negative_rate: 0, review_penalty: 0, target_bonus: 2, google_score: 2, score_note: "", computed_at: 1 };
  const ctx = { helpers: { httpRequest: async (o) => { calls.push(o); return { code: 0, data: { items: [], has_more: false } }; } } };
  const fn = new AsyncFunction("$input", "$", "$env", codeOf("Upsert Scorecard"));
  const [out] = await fn.call(ctx, { first: () => ({ json: { month: "2026-10", rows: [row] } }) }, (name) => nodes[name], ZHAO_ENV);
  assert.match(out.json.text, /metrics-text/);
  assert.match(out.json.text, /stb: 2\/2 nouveaux avis, 0 négatif\(s\), score Google \+2/);
  const write = calls.find((c) => c.method === "POST" && /batch_create|records$/.test(c.url));
  assert.ok(write, "creates the row when none exists");
  assert.ok(!JSON.stringify(write.body ?? write.json ?? "").includes("case_count"));
});

test("Config defaults to the 25th cycle and the default month is the cycle that just ended", async () => {
  const cfg = Object.fromEntries(wf.nodes.find((n) => n.name === "Config").parameters.assignments.assignments.map((a) => [a.name, a.value]));
  assert.equal(cfg.cutoffDay, 25);
  const fn = new AsyncFunction("$input", "$", "$env", codeOf("Resolve Month"));
  const [out] = await fn({}, () => ({ first: () => ({ json: { ...cfg, targetMonth: "" } }) }), {});
  const { cycleMonthOf, previousMonth } = await import("../src/lib/time.js");
  assert.equal(out.json.month, previousMonth(cycleMonthOf(Date.now(), 25)));
});

test("Compute Scorecard moves manually reassigned reviews between stores using Review_Records", async () => {
  const stores = [{ json: { code: 0, data: { items: [
    { record_id: "1", fields: { store_id: t("ZHAO-003"), is_active: true, monthly_review_target: 20 } },
    { record_id: "2", fields: { store_id: t("ZHAO-004"), is_active: true, monthly_review_target: 20 } },
  ] } } }];
  const day = (id, store, total, negative) => ({ record_id: id, fields: { store_id: t(store), review_date: Date.parse("2026-11-01T00:00:00+01:00"), total_count: total, negative_count: negative } });
  const daily = [{ json: { code: 0, data: { items: [day("d1", "ZHAO-003", 10, 3), day("d2", "ZHAO-004", 5, 0)] } } }];
  const nodes = {
    "Resolve Month": { first: () => ({ json: { month: "2026-10", cutoffDay: 25 } }) },
    "Collect Stores": { first: () => ({ json: { pages: stores } }) },
    "Read Daily Counts In Cycle": { all: () => daily },
    Config: { first: () => ({ json: { larkApiBase: "https://x", larkAppToken: "app", reviewsTableId: "tblR" } }) },
    "Lark Token": { first: () => ({ json: { tenant_access_token: "tok" } }) },
  };
  const calls = [];
  const item = (key, store, rating) => ({ record_id: key, fields: { review_key: t(key), store_id: t(store), rating, created_at: Date.parse("2026-11-01T12:00:00+01:00") } });
  const ctx = { helpers: { httpRequest: async (o) => {
    calls.push(o);
    return { code: 0, data: { items: [item("ZHAO-003:a", "ZHAO-004", 1), item("ZHAO-003:b", "ZHAO-004", 2), item("ZHAO-003:c", "ZHAO-003", 1)], has_more: false } };
  } } };
  const fn = new AsyncFunction("$input", "$", "$env", codeOf("Compute Scorecard"));
  const [out] = await fn.call(ctx, {}, (name) => nodes[name], ZHAO_ENV);
  const by = Object.fromEntries(out.json.rows.map((r) => [r.store_id, r]));
  assert.deepEqual([by["ZHAO-003"].new_reviews, by["ZHAO-003"].negative_count], [8, 1]);
  assert.deepEqual([by["ZHAO-004"].new_reviews, by["ZHAO-004"].negative_count], [7, 2]);
  const search = calls.find((c) => /tblR\/records\/search/.test(c.url));
  assert.ok(search, "reads Review_Records for the cycle");
  assert.match(JSON.stringify(search.body), /created_at/);
  assert.ok(!search.body.filter, "no date filter: Lark rejects isGreaterEqual on date fields (InvalidFilter)");
});

test("Compute Metrics reads Review_Records for the cycle and applies manual store reassignments to by-date counts", async () => {
  const stores = [{ json: { code: 0, data: { items: [
    { record_id: "1", fields: { store_id: t("ZHAO-003"), is_active: true, collection_mode: "GBP_API" } },
    { record_id: "2", fields: { store_id: t("ZHAO-004"), is_active: true, collection_mode: "GBP_API" } },
  ] } } }];
  const day = (id, store, total) => ({ record_id: id, fields: { store_id: t(store), review_date: Date.parse("2026-11-01T00:00:00+01:00"), total_count: total, negative_count: 0 } });
  const dailyItems = [{ json: { code: 0, data: { items: [day("d1", "ZHAO-003", 10), day("d2", "ZHAO-004", 5)] } } }];
  const nodes = {
    "Resolve Month": { first: () => ({ json: { month: "2026-10", cutoffDay: 25 } }) },
    "Collect Stores": { first: () => ({ json: { pages: stores } }) },
    "Collect Snapshots": { first: () => ({ json: { pages: [] } }) },
    Config: { first: () => ({ json: { larkApiBase: "https://x", larkAppToken: "app", reviewsTableId: "tblR" } }) },
    "Lark Token": { first: () => ({ json: { tenant_access_token: "tok" } }) },
  };
  const calls = [];
  const item = (key, store) => ({ record_id: key, fields: { review_key: t(key), store_id: t(store), rating: 1, created_at: Date.parse("2026-11-01T12:00:00+01:00") } });
  const ctx = { helpers: { httpRequest: async (o) => { calls.push(o); return { code: 0, data: { items: [item("ZHAO-003:a", "ZHAO-004")], has_more: false } }; } } };
  const fn = new AsyncFunction("$input", "$", "$env", codeOf("Compute Metrics"));
  const [out] = await fn.call(ctx, { all: () => dailyItems }, (name) => nodes[name], ZHAO_ENV);
  const by = Object.fromEntries(out.json.rows.map((r) => [r.store_id, r]));
  assert.equal(by["ZHAO-003"].new_reviews_by_date, 9);
  assert.equal(by["ZHAO-004"].new_reviews_by_date, 6);
  assert.ok(calls.some((c) => /tblR\/records\/search/.test(c.url)));
});

test("the daily trigger computes the running cycle and is flagged so nothing is notified", async () => {
  assert.equal(wf.connections["Daily 05:00 Paris"].main[0][0].node, "Config");
  const fn = new AsyncFunction("$input", "$", "$env", codeOf("Resolve Month"));
  const $ = (name) => (name === "Daily 05:00 Paris" ? { isExecuted: true } : { first: () => ({ json: { cutoffDay: 25, targetMonth: "" } }) });
  const [out] = await fn({}, $, {});
  const { cycleMonthOf } = await import("../src/lib/time.js");
  assert.equal(out.json.month, cycleMonthOf(Date.now(), 25));
  assert.equal(out.json.daily, true);
});
