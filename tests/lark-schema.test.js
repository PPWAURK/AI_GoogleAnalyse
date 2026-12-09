import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fieldPayload, tablePayload, planSetup, setupBase } from "../src/lib/lark-schema.js";

const schema = JSON.parse(readFileSync(new URL("../lark/base-schema.json", import.meta.url), "utf8"));

test("fieldPayload maps each schema type to a Lark field type", () => {
  assert.deepEqual(fieldPayload({ name: "a", type: "text" }), { field_name: "a", type: 1 });
  assert.deepEqual(fieldPayload({ name: "n", type: "number" }), { field_name: "n", type: 2 });
  assert.deepEqual(fieldPayload({ name: "c", type: "checkbox" }), { field_name: "c", type: 7 });
  assert.deepEqual(fieldPayload({ name: "u", type: "url" }), { field_name: "u", type: 15 });
  assert.deepEqual(fieldPayload({ name: "p", type: "person" }), { field_name: "p", type: 11, property: { multiple: false } });
  assert.equal(fieldPayload({ name: "d", type: "date" }).type, 5);
  assert.equal(fieldPayload({ name: "d", type: "datetime" }).property.date_formatter, "yyyy/MM/dd HH:mm");
});

test("select fields carry their options; missing options are allowed", () => {
  const single = fieldPayload({ name: "m", type: "single_select", options: ["GBP_API", "MANUAL"] });
  assert.equal(single.type, 3);
  assert.deepEqual(single.property.options, [{ name: "GBP_API" }, { name: "MANUAL" }]);
  const multi = fieldPayload({ name: "x", type: "multi_select", options: ["a"] });
  assert.equal(multi.type, 4);
  const noOptions = fieldPayload({ name: "region", type: "single_select" });
  assert.equal(noOptions.type, 3);
  assert.equal(noOptions.property, undefined);
});

test("formula fields are created as number placeholders", () => {
  const f = fieldPayload({ name: "total_score", type: "formula" });
  assert.equal(f.type, 2);
});

test("an unknown field type fails loudly", () => {
  assert.throws(() => fieldPayload({ name: "x", type: "hologram" }), /hologram/);
});

test("tablePayload puts the key field first and as text", () => {
  for (const [name, table] of Object.entries(schema.tables)) {
    const payload = tablePayload(name, table);
    assert.equal(payload.table.name, name);
    assert.equal(payload.table.fields[0].field_name, table.key);
    assert.equal(payload.table.fields[0].type, 1, `${name} primary field must be text`);
    assert.equal(payload.table.fields.length, table.fields.length);
  }
});

test("planSetup lists every table and flags those that already exist", () => {
  const plan = planSetup(schema, [{ name: "Stores", table_id: "tblOld" }]);
  assert.equal(plan.length, Object.keys(schema.tables).length);
  assert.equal(plan.find((p) => p.name === "Stores").action, "skip");
  assert.equal(plan.find((p) => p.name === "Snapshots").action, "create");
});

test("setupBase creates only missing tables and returns their IDs", async () => {
  const created = [];
  const client = {
    listTables: async () => [{ name: "Stores", table_id: "tblStores" }],
    createTable: async (payload) => { created.push(payload.table.name); return { table_id: `tbl_${payload.table.name}` }; },
  };
  const result = await setupBase(schema, client);
  assert.ok(!created.includes("Stores"));
  assert.equal(created.length, Object.keys(schema.tables).length - 1);
  assert.equal(result.Stores, "tblStores");
  assert.equal(result.Snapshots, "tbl_Snapshots");
});

test("setupBase stops with a clear message if a table cannot be created", async () => {
  const client = {
    listTables: async () => [],
    createTable: async () => { throw new Error("Lark 99991672: no permission"); },
  };
  await assert.rejects(() => setupBase(schema, client), /Stores.*no permission/);
});

import { compareFieldTypes, fieldTypeName } from "../src/lib/lark-schema.js";

const storesTable = { key: "store_id", fields: [{ name: "store_id", type: "text" }, { name: "is_active", type: "checkbox" }, { name: "monthly_review_target", type: "number" }] };

test("compareFieldTypes reports fields created with the wrong type", () => {
  const actual = [{ field_name: "store_id", type: 1 }, { field_name: "is_active", type: 1 }, { field_name: "monthly_review_target", type: 1 }];
  const result = compareFieldTypes(storesTable, actual);
  assert.deepEqual(result.mismatched.map((m) => m.name), ["is_active", "monthly_review_target"]);
  assert.equal(result.mismatched[0].expected, 7);
  assert.equal(result.mismatched[0].actual, 1);
  assert.deepEqual(result.missing, []);
});

test("compareFieldTypes reports missing fields and accepts a correct table", () => {
  const ok = compareFieldTypes(storesTable, [{ field_name: "store_id", type: 1 }, { field_name: "is_active", type: 7 }, { field_name: "monthly_review_target", type: 2 }]);
  assert.deepEqual(ok, { mismatched: [], missing: [] });
  const missing = compareFieldTypes(storesTable, [{ field_name: "store_id", type: 1 }]);
  assert.deepEqual(missing.missing, ["is_active", "monthly_review_target"]);
});

test("fieldTypeName gives a readable Chinese name", () => {
  assert.equal(fieldTypeName(7), "复选框");
  assert.equal(fieldTypeName(1), "文本");
  assert.equal(fieldTypeName(999), "未知类型 999");
});

test("compareFieldTypes accepts a real formula field where the schema expects a formula", () => {
  const table = { key: "k", fields: [{ name: "k", type: "text" }, { name: "total_score", type: "formula" }] };
  const result = compareFieldTypes(table, [{ field_name: "k", type: 1 }, { field_name: "total_score", type: 20 }]);
  assert.deepEqual(result, { mismatched: [], missing: [] });
});
