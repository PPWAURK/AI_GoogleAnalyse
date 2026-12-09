import { test } from "node:test";
import assert from "node:assert/strict";
import { buildWorkflowA } from "../scripts/workflow-a.mjs";
import { run as diff } from "../src/nodes/diff-reviews.js";
import { larkKeyPrefixFilter } from "../src/lib/lark.js";

const ZHAO_ENV = { ZHAO_API_URL: "https://zhao.test/api", REVIEWS_PIPELINE_TOKEN: "pt" };
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const wf = buildWorkflowA().toJSON();
const codeOf = (name) => wf.nodes.find((n) => n.name === name).parameters.jsCode;
const nodes = {
  Config: { first: () => ({ json: { larkApiBase: "https://x", larkAppToken: "app", reviewsTableId: "tblR", dailyWindowDays: 70 } }) },
  "Lark Token": { first: () => ({ json: { tenant_access_token: "tok" } }) },
};

const text = (value) => [{ type: "text", text: value }];
// 审核员把这条评论的 store_id 手改成了 ZHAO-004，但 review_key 还是 ZHAO-003:g1
const reassigned = { record_id: "rec1", fields: { review_key: text("ZHAO-003:g1"), store_id: text("ZHAO-004"), store_name: text("Opéra"), rating: 3, updated_at: 100, has_reply: false } };

/** 按过滤条件返回行的假 Lark：支持 store_id 的 is 和 review_key 的 contains。 */
function filteringStub(rows) {
  const calls = [];
  const matches = (row, c) => {
    const value = row.fields[c.field_name]?.[0]?.text ?? "";
    return c.operator === "is" ? value === c.value[0] : c.operator === "contains" ? value.includes(c.value[0]) : true;
  };
  const httpRequest = async (o) => {
    calls.push(o);
    if (/records\/search/.test(o.url)) {
      const conditions = o.body?.filter?.conditions ?? [];
      return { code: 0, data: { items: rows.filter((r) => conditions.every((c) => matches(r, c))), has_more: false } };
    }
    return { code: 0, data: { records: o.body?.records ?? [] } };
  };
  return { ctx: { helpers: { httpRequest } }, calls };
}

const input = (review) => ({ first: () => ({ json: { store_id: "ZHAO-003", status: "OK", positives: [], reviews: [review] } }) });
const incoming = { review_key: "ZHAO-003:g1", store_id: "ZHAO-003", store_name: "Louvre", google_review_id: "g1", rating: 3, updated_at: 100, has_reply: false, last_seen_at: 999 };

test("larkKeyPrefixFilter matches review_key by its store prefix, whatever store_id says now", () => {
  assert.deepEqual(larkKeyPrefixFilter("review_key", "ZHAO-003"), { field_name: "review_key", operator: "contains", value: ["ZHAO-003:"] });
});

test("a review a reviewer moved to another store is still found, so collector A does not create a duplicate", async () => {
  const { ctx, calls } = filteringStub([reassigned]);
  const fn = new AsyncFunction("$input", "$", "$env", codeOf("Upsert Reviews"));
  const [out] = await fn.call(ctx, input(incoming), (name) => nodes[name], ZHAO_ENV);
  assert.equal(out.json.created, 0);
  assert.equal(calls.some((c) => /batch_create/.test(c.url)), false);
});

test("refreshing a moved review never writes store_id or store_name back", () => {
  const existing = [{ record_id: "rec1", review_key: "ZHAO-003:g1", rating: 3, updated_at: 50, has_reply: false }];
  const out = diff([{ ...incoming, updated_at: 200 }], existing);
  assert.equal(out.toUpdate.length, 1);
  assert.equal("store_id" in out.toUpdate[0].fields, false);
  assert.equal("store_name" in out.toUpdate[0].fields, false);
  assert.equal(out.toUpdate[0].fields.updated_at, 200);
});
