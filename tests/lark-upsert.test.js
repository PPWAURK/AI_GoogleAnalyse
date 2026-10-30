import { test } from "node:test";
import assert from "node:assert/strict";
import { createLarkClient, cleanFields } from "../src/nodes/lark-upsert.js";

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
