import { test } from "node:test";
import assert from "node:assert/strict";
import { createLarkClient, cleanFields, createZhaoClient } from "../src/nodes/lark-upsert.js";

function fakeHttp(script) {
  const calls = [];
  const http = async (opts) => {
    calls.push(opts);
    return script(opts, calls.length);
  };
  return { http, calls };
}

test("search follows page_token and flattens records", async () => {
  const { http, calls } = fakeHttp((opts, n) => {
    if (n === 1) return { code: 0, data: { items: [{ record_id: "a", fields: { review_key: [{ type: "text", text: "k1" }] } }], has_more: true, page_token: "p2" } };
    return { code: 0, data: { items: [{ record_id: "b", fields: { review_key: [{ type: "text", text: "k2" }] } }], has_more: false } };
  });
  const client = createLarkClient({ apiBase: "https://open.larksuite.com", appToken: "app", token: "tok", http });
  const rows = await client.search("tbl", [{ field_name: "store_id", operator: "is", value: ["A"] }], ["review_key"]);
  assert.deepEqual(rows.map((r) => r.review_key), ["k1", "k2"]);
  assert.match(calls[1].url, /page_token=p2/);
  assert.equal(calls[0].headers.Authorization, "Bearer tok");
  assert.deepEqual(calls[0].body.field_names, ["review_key"]);
});

test("batchCreate chunks at 500 and surfaces Lark error codes", async () => {
  const { http, calls } = fakeHttp(() => ({ code: 0, data: {} }));
  const client = createLarkClient({ apiBase: "x", appToken: "app", token: "t", http });
  const created = await client.batchCreate("tbl", Array.from({ length: 1001 }, (_, i) => ({ fields: { i } })));
  assert.equal(created, 1001);
  assert.equal(calls.length, 3);
  const failing = createLarkClient({ apiBase: "x", appToken: "app", token: "t", http: async () => ({ code: 1254045, msg: "FieldNameNotFound" }) });
  await assert.rejects(() => failing.batchCreate("tbl", [{ fields: {} }]), /1254045/);
});

test("upsertByKey updates when found, creates otherwise", async () => {
  const { http, calls } = fakeHttp((opts, n) => {
    if (opts.url.includes("/records/search")) {
      return n === 1 ? { code: 0, data: { items: [{ record_id: "rec9", fields: {} }], has_more: false } } : { code: 0, data: { items: [], has_more: false } };
    }
    return { code: 0, data: {} };
  });
  const client = createLarkClient({ apiBase: "x", appToken: "app", token: "t", http });
  assert.equal(await client.upsertByKey("tbl", "snapshot_key", { snapshot_key: "A:2026-10-30", review_total: 5 }), "updated");
  assert.match(calls[1].url, /batch_update/);
  assert.equal(calls[1].body.records[0].record_id, "rec9");
  assert.equal(await client.upsertByKey("tbl", "snapshot_key", { snapshot_key: "B:2026-10-30", review_total: 5 }), "created");
  assert.match(calls[3].url, /batch_create/);
});

test("cleanFields strips null values", () => {
  assert.deepEqual(cleanFields({ a: 1, b: null, c: undefined, d: 0, e: "" }), { a: 1, d: 0, e: "" });
});

test("upsertByKey clears listed fields on update when the new row has no value, and never sends them on create", async () => {
  const { http, calls } = fakeHttp((opts, n) => {
    if (opts.url.includes("/records/search")) {
      return n === 1 ? { code: 0, data: { items: [{ record_id: "rec9", fields: {} }], has_more: false } } : { code: 0, data: { items: [], has_more: false } };
    }
    return { code: 0, data: {} };
  });
  const client = createLarkClient({ apiBase: "x", appToken: "app", token: "t", http });
  const clear = ["completion_met", "completion_mid", "completion_low"];
  const row = { score_key: "A:2026-10", completion_rate: 0.93, completion_mid: 0.93 };
  await client.upsertByKey("tbl", "score_key", row, { clear });
  assert.deepEqual(calls[1].body.records[0].fields, { score_key: "A:2026-10", completion_rate: 0.93, completion_mid: 0.93, completion_met: null, completion_low: null });
  await client.upsertByKey("tbl", "score_key", { ...row, score_key: "B:2026-10" }, { clear });
  assert.deepEqual(calls[3].body.records[0].fields, { score_key: "B:2026-10", completion_rate: 0.93, completion_mid: 0.93 });
});

test("createZhaoClient talks to the ZHAO's family pipeline API with the pipeline token", async () => {
  const calls = [];
  const http = async (o) => {
    calls.push(o);
    return { code: 0, data: { items: [{ record_id: "1", fields: { store_id: "ZHAO-001" } }], has_more: false } };
  };
  const client = createZhaoClient({ apiBase: "https://api.zhaosfamily.com/api/", token: "pt", http });
  const rows = await client.search("stores", [], ["store_id"]);
  assert.deepEqual(rows, [{ record_id: "1", store_id: "ZHAO-001" }]);
  assert.equal(calls[0].url, "https://api.zhaosfamily.com/api/google-reviews/pipeline/tables/stores/records/search?page_size=500");
  assert.equal(calls[0].headers.Authorization, "Bearer pt");
});

test("createZhaoClient refuses to run without its n8n environment variables", () => {
  assert.throws(() => createZhaoClient({ apiBase: "", token: "pt", http: async () => ({}) }), /ZHAO_API_URL/);
  assert.throws(() => createZhaoClient({ apiBase: "https://x/api", token: undefined, http: async () => ({}) }), /REVIEWS_PIPELINE_TOKEN/);
});
