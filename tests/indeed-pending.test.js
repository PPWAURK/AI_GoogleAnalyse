import { test } from "node:test";
import assert from "node:assert/strict";
import { isPending } from "../scripts/indeed-pending.mjs";

const base = { "Sources de recrutement": "Indeed", CV: "https://cts.indeed.com/v1/abc" };

test("is pending when score is missing", () => {
  assert.equal(isPending(base), true);
});

test("is pending when Lark returns the empty score as null", () => {
  assert.equal(isPending({ ...base, "Score de correspondance IA": null }), true);
});

test("is not pending once a score exists, even 0", () => {
  assert.equal(isPending({ ...base, "Score de correspondance IA": 0 }), false);
  assert.equal(isPending({ ...base, "Score de correspondance IA": 62 }), false);
});

test("is not pending without a CV link or for other sources", () => {
  assert.equal(isPending({ ...base, CV: null }), false);
  assert.equal(isPending({ ...base, "Sources de recrutement": "France Travail" }), false);
});
