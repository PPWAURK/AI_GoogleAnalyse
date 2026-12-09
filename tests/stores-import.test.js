import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildStoreRows, importStores } from "../src/lib/stores-import.js";

const GBP_ID = "accounts/108698736390735767360/locations/9744550820432480720";
const store = (overrides = {}) => ({
  store_id: "ZHAO-001",
  store_name: "La Taverne de Zhao - Canal Saint-Martin",
  google_maps_url: "https://www.google.com/maps?ftid=abc",
  collection_mode: "SCRAPER",
  is_active: true,
  gbp_location_id: GBP_ID,
  ...overrides,
});

test("buildStoreRows switches stores to GBP_API and adds the monthly target", () => {
  const [row] = buildStoreRows([store()], { "ZHAO-001": 20 });
  assert.equal(row.store_id, "ZHAO-001");
  assert.equal(row.collection_mode, "GBP_API");
  assert.equal(row.is_active, true);
  assert.equal(row.monthly_review_target, 20);
  assert.equal(row.gbp_location_id, GBP_ID);
  assert.deepEqual(row.google_maps_url, { link: "https://www.google.com/maps?ftid=abc", text: "Google Maps" });
});

test("a store without a target fails loudly instead of being silently skipped", () => {
  assert.throws(() => buildStoreRows([store()], {}), /ZHAO-001.*monthly_review_target/);
});

test("a malformed gbp_location_id is rejected", () => {
  assert.throws(() => buildStoreRows([store({ gbp_location_id: "locations/123" })], { "ZHAO-001": 20 }), /accounts\/.*locations/);
});

test("a store without a maps URL simply omits that field", () => {
  const [row] = buildStoreRows([store({ google_maps_url: undefined })], { "ZHAO-001": 20 });
  assert.equal("google_maps_url" in row, false);
});

test("duplicate store_ids are rejected", () => {
  assert.throws(() => buildStoreRows([store(), store()], { "ZHAO-001": 20 }), /duplicate/i);
});

test("importStores upserts every row by store_id and reports the counts", async () => {
  const calls = [];
  const client = { upsertByKey: async (table, key, fields) => { calls.push([table, key, fields.store_id]); return calls.length === 1 ? "created" : "updated"; } };
  const rows = buildStoreRows([store(), store({ store_id: "ZHAO-002" })], { "ZHAO-001": 20, "ZHAO-002": 40 });
  const out = await importStores(client, "tblStores", rows);
  assert.deepEqual(out, { created: 1, updated: 1 });
  assert.deepEqual(calls.map((c) => c[1]), ["store_id", "store_id"]);
});

test("the shipped target file covers every store in data/stores.json", () => {
  const stores = JSON.parse(readFileSync(new URL("../data/stores.json", import.meta.url), "utf8"));
  const targets = JSON.parse(readFileSync(new URL("../lark/store-targets.json", import.meta.url), "utf8"));
  const rows = buildStoreRows(stores, targets);
  assert.equal(rows.length, 13);
  assert.ok(rows.every((r) => [20, 30, 40].includes(r.monthly_review_target)));
});

import { adaptRowsToFields } from "../src/lib/stores-import.js";

const FIELD = (name, type) => ({ field_name: name, type });
const BASE_FIELDS = [FIELD("store_id", 1), FIELD("store_name", 1), FIELD("gbp_location_id", 1), FIELD("collection_mode", 3), FIELD("is_active", 7), FIELD("monthly_review_target", 2)];

test("adaptRowsToFields writes the maps link as a plain string when the field is text", () => {
  const rows = buildStoreRows([store()], { "ZHAO-001": 20 });
  const [row] = adaptRowsToFields(rows, [...BASE_FIELDS, FIELD("google_maps_url", 1)]);
  assert.equal(row.google_maps_url, "https://www.google.com/maps?ftid=abc");
});

test("adaptRowsToFields keeps the {link,text} object when the field is a hyperlink", () => {
  const rows = buildStoreRows([store()], { "ZHAO-001": 20 });
  const [row] = adaptRowsToFields(rows, [...BASE_FIELDS, FIELD("google_maps_url", 15)]);
  assert.equal(row.google_maps_url.link, "https://www.google.com/maps?ftid=abc");
});

test("adaptRowsToFields names fields that are missing from the table", () => {
  const rows = buildStoreRows([store()], { "ZHAO-001": 20 });
  assert.throws(() => adaptRowsToFields(rows, BASE_FIELDS), /google_maps_url/);
});

test("adaptRowsToFields does not mutate the input rows", () => {
  const rows = buildStoreRows([store()], { "ZHAO-001": 20 });
  const before = JSON.stringify(rows);
  adaptRowsToFields(rows, [...BASE_FIELDS, FIELD("google_maps_url", 1)]);
  assert.equal(JSON.stringify(rows), before);
});
