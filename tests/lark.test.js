import { test } from "node:test";
import assert from "node:assert/strict";
import { flattenLarkFields, collectLarkRecords, chunk, larkDateRangeFilter } from "../src/lib/lark.js";

test("flattenLarkFields joins text segments and unwraps url/person", () => {
  const rec = {
    record_id: "rec1",
    fields: {
      store_id: [{ type: "text", text: "ZHAO-" }, { type: "text", text: "001" }],
      google_maps_url: { link: "https://maps.google.com/x", text: "x" },
      manager: [{ id: "ou_1", name: "Li" }],
      is_active: true,
      review_total: 512,
      empty: [],
    },
  };
  const flat = flattenLarkFields(rec);
  assert.equal(flat.store_id, "ZHAO-001");
  assert.equal(flat.google_maps_url, "https://maps.google.com/x");
  assert.deepEqual(flat.manager, ["Li"]);
  assert.equal(flat.is_active, true);
  assert.equal(flat.review_total, 512);
  assert.equal(flat.empty, null);
});

test("collectLarkRecords merges pages and throws on API error code", () => {
  const pages = [
    { json: { code: 0, data: { items: [{ record_id: "a", fields: { store_id: "A" } }] } } },
    { json: { code: 0, data: { items: [{ record_id: "b", fields: { store_id: "B" } }] } } },
  ];
  assert.equal(collectLarkRecords(pages).length, 2);
  assert.throws(() => collectLarkRecords([{ json: { code: 99991663, msg: "token invalid" } }]), /99991663/);
});

test("chunk and date filter", () => {
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  const f = larkDateRangeFilter("created_at", 10, 20);
  assert.equal(f[0].operator, "isGreaterEqual");
  assert.deepEqual(f[1].value, ["ExactDate", "20"]);
});
