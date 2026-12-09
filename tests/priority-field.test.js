import test from "node:test";
import assert from "node:assert/strict";
import { priorityFor } from "../scripts/add-priority-field.mjs";

test("priorityFor: 75 分及以上为 Contacter", () => {
  assert.equal(priorityFor(75), "Contacter");
  assert.equal(priorityFor(92), "Contacter");
});

test("priorityFor: 50–74 为 À considérer", () => {
  assert.equal(priorityFor(50), "À considérer");
  assert.equal(priorityFor(74), "À considérer");
});

test("priorityFor: 低于 50 为 Peu prioritaire，0 分也算", () => {
  assert.equal(priorityFor(49), "Peu prioritaire");
  assert.equal(priorityFor(0), "Peu prioritaire");
});

test("priorityFor: 字符串数字可用，空值和非数字返回 undefined", () => {
  assert.equal(priorityFor("62"), "À considérer");
  assert.equal(priorityFor(null), undefined);
  assert.equal(priorityFor(undefined), undefined);
  assert.equal(priorityFor("abc"), undefined);
});
