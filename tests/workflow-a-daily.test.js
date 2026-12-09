import { test } from "node:test";
import assert from "node:assert/strict";
import { buildWorkflowA } from "../scripts/workflow-a.mjs";

const ZHAO_ENV = { ZHAO_API_URL: "https://zhao.test/api", REVIEWS_PIPELINE_TOKEN: "pt" };
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const wf = buildWorkflowA().toJSON();
const codeOf = (name) => wf.nodes.find((n) => n.name === name).parameters.jsCode;

const nodes = {
  Config: { first: () => ({ json: { larkApiBase: "https://x", larkAppToken: "app", dailyTableId: "tblD", reviewsTableId: "tblR", dailyWindowDays: 70 } }) },
  "Lark Token": { first: () => ({ json: { tenant_access_token: "tok" } }) },
};

function stubContext(existingItems = []) {
  const calls = [];
  const ctx = { helpers: { httpRequest: async (o) => {
    calls.push(o);
    if (/records\/search/.test(o.url)) return { code: 0, data: { items: existingItems, has_more: false } };
    return { code: 0, data: { records: o.body?.records ?? [] } };
  } } };
  return { ctx, calls };
}

test("Upsert Daily Counts creates missing days and drops the daily payload from the output", async () => {
  const { ctx, calls } = stubContext();
  const input = { first: () => ({ json: { store_id: "A", status: "OK", daily: [
    { daily_key: "A:2026-11-20", store_id: "A", review_date: 1, total_count: 3, negative_count: 1, updated_at: 5 },
  ] } }) };
  const fn = new AsyncFunction("$input", "$", "$env", codeOf("Upsert Daily Counts"));
  const [out] = await fn.call(ctx, input, (name) => nodes[name], ZHAO_ENV);
  const create = calls.find((c) => /batch_create/.test(c.url));
  assert.ok(create, "batch_create called");
  assert.equal(create.body.records[0].fields.daily_key, "A:2026-11-20");
  assert.equal(out.json.daily_created, 1);
  assert.equal("daily" in out.json, false);
});

test("Upsert Daily Counts passes failed stores through untouched", async () => {
  const { ctx, calls } = stubContext();
  const fn = new AsyncFunction("$input", "$", "$env", codeOf("Upsert Daily Counts"));
  const [out] = await fn.call(ctx, { first: () => ({ json: { store_id: "A", status: "FAILED", error: "401" } }) }, (n) => nodes[n], ZHAO_ENV);
  assert.equal(out.json.status, "FAILED");
  assert.equal(calls.length, 0);
});

test("workflow A writes daily counts between reviews and the snapshot", () => {
  assert.equal(wf.connections["Upsert Reviews"].main[0][0].node, "Upsert Daily Counts");
  assert.equal(wf.connections["Upsert Daily Counts"].main[0][0].node, "Upsert Snapshot");
});
