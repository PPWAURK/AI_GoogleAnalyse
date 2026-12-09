import { test } from "node:test";
import assert from "node:assert/strict";
import { shortStoreName } from "../src/lib/store-name.js";
import { run as normalize } from "../src/nodes/normalize-reviews.js";

test("shortStoreName drops the brand prefix, in any case and spacing", () => {
  assert.equal(shortStoreName({ store_id: "ZHAO-002", store_name: "La Taverne de Zhao - Grands Boulevards" }), "Grands Boulevards");
  assert.equal(shortStoreName({ store_id: "X", store_name: "la taverne de zhao–Opéra" }), "Opéra");
});

test("shortStoreName falls back to the store id when there is no name", () => {
  assert.equal(shortStoreName({ store_id: "ZHAO-009" }), "ZHAO-009");
  assert.equal(shortStoreName({ store_id: "ZHAO-009", store_name: "  " }), "ZHAO-009");
});

test("normalize stamps every negative review with the short store name for chart axes", () => {
  const store = { store_id: "ZHAO-009", store_name: "La Taverne de Zhao - Bastille" };
  const page = { json: { reviews: [{ reviewId: "a", starRating: "ONE", comment: "x", createTime: "2026-10-10T10:00:00Z", updateTime: "2026-10-10T10:00:00Z" }], totalReviewCount: 1, averageRating: 1 } };
  const out = normalize([page], store, Date.parse("2026-10-20T00:00:00Z"));
  assert.equal(out.reviews[0].store_name, "Bastille");
});
