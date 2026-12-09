import { test } from "node:test";
import assert from "node:assert/strict";
import { viewName, filterProperty, planViews, createViews } from "../src/lib/store-views.js";

const stores = [
  { store_id: "ZHAO-004", store_name: "La Taverne de Zhao - Opéra" },
  { store_id: "ZHAO-013", store_name: "La Taverne de Zhao - Parly 2" },
];

test("viewName drops the brand prefix and keeps the store id", () => {
  assert.equal(viewName(stores[0]), "Opéra · ZHAO-004");
  assert.equal(viewName({ store_id: "X-1", store_name: "Autre nom" }), "Autre nom · X-1");
});

test("filterProperty filters store_id equals the store, using Lark's stringified value", () => {
  const prop = filterProperty("fldABC", "ZHAO-004");
  assert.equal(prop.filter_info.conjunction, "and");
  assert.deepEqual(prop.filter_info.conditions, [{ field_id: "fldABC", operator: "is", value: JSON.stringify(["ZHAO-004"]) }]);
});

test("planViews skips views that already exist by name", () => {
  const plan = planViews(stores, [{ view_name: "Opéra · ZHAO-004", view_id: "vew1" }]);
  assert.deepEqual(plan.map((p) => [p.store.store_id, p.action]), [["ZHAO-004", "skip"], ["ZHAO-013", "create"]]);
});

test("createViews creates each missing view and sets its filter", async () => {
  const calls = [];
  const client = {
    listViews: async () => [],
    createView: async (name) => { calls.push(["create", name]); return { view_id: `vew_${name}` }; },
    setFilter: async (viewId, prop) => { calls.push(["filter", viewId, prop.filter_info.conditions[0].value]); },
  };
  const result = await createViews(stores, "fldS", client);
  assert.deepEqual(result, { created: 2, skipped: 0, filterFailed: [] });
  assert.deepEqual(calls[1], ["filter", "vew_Opéra · ZHAO-004", '["ZHAO-004"]']);
});

test("a failing filter is reported but does not stop the other stores", async () => {
  const client = {
    listViews: async () => [],
    createView: async (name) => ({ view_id: `vew_${name}` }),
    setFilter: async (viewId) => { if (viewId.includes("ZHAO-004")) throw new Error("Lark 1254030: bad filter"); },
  };
  const result = await createViews(stores, "fldS", client);
  assert.equal(result.created, 2);
  assert.deepEqual(result.filterFailed.map((f) => f.store_id), ["ZHAO-004"]);
  assert.match(result.filterFailed[0].error, /bad filter/);
});

test("re-running creates nothing when every view exists", async () => {
  const client = {
    listViews: async () => stores.map((s) => ({ view_name: viewName(s), view_id: "v" })),
    createView: async () => { throw new Error("should not be called"); },
    setFilter: async () => { throw new Error("should not be called"); },
  };
  assert.deepEqual(await createViews(stores, "fldS", client), { created: 0, skipped: 2, filterFailed: [] });
});
