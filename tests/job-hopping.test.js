import { test } from "node:test";
import assert from "node:assert/strict";
import { jobHoppingCheck } from "../scripts/job-hopping.mjs";

const job = (employer, start, end = "") => ({ employer, start, end });

test("flags four different employers starting within twelve months", () => {
  const r = jobHoppingCheck([
    job("A", "2025-01"),
    job("B", "2025-04"),
    job("C", "2025-08"),
    job("D", "2025-12"),
  ]);
  assert.equal(r.flag, true);
  assert.match(r.detail, /4/);
});

test("does not flag three jobs in a year", () => {
  const r = jobHoppingCheck([job("A", "2025-01"), job("B", "2025-04"), job("C", "2025-08")]);
  assert.equal(r.flag, false);
});

test("does not flag four jobs spread over more than twelve months", () => {
  const r = jobHoppingCheck([
    job("A", "2023-01"),
    job("B", "2023-09"),
    job("C", "2024-04"),
    job("D", "2025-03"),
  ]);
  assert.equal(r.flag, false);
});

test("counts the same employer only once", () => {
  const r = jobHoppingCheck([
    job("Quick", "2025-01"),
    job("quick ", "2025-03"),
    job("Quick", "2025-05"),
    job("B", "2025-07"),
    job("C", "2025-09"),
  ]);
  assert.equal(r.flag, false);
});

test("ignores jobs without a usable start month", () => {
  const r = jobHoppingCheck([
    job("A", "2025"),
    job("B", ""),
    job("C", "2025-03"),
    job("D", "2025-05"),
    job("E", "2025-06"),
  ]);
  assert.equal(r.flag, false);
});

test("handles missing or invalid input", () => {
  assert.equal(jobHoppingCheck(undefined).flag, false);
  assert.equal(jobHoppingCheck([]).flag, false);
  assert.equal(jobHoppingCheck("n/a").flag, false);
});

test("finds a dense window in a longer history", () => {
  const r = jobHoppingCheck([
    job("Old", "2018-02"),
    job("A", "2024-10"),
    job("B", "2025-01"),
    job("C", "2025-05"),
    job("D", "2025-09"),
    job("E", "2026-06"),
  ]);
  assert.equal(r.flag, true);
});
