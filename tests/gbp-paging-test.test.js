import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPagingTest } from "../scripts/gbp-paging-test.mjs";

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const wf = buildPagingTest();

test("paging test workflow chains trigger → A → B → C → Summary", () => {
  assert.deepEqual(Object.keys(wf.connections), ["Manual Trigger", "Test A", "Test B", "Test C"]);
  assert.equal(wf.connections["Test C"].main[0][0].node, "Summary");
});

test("the three variants differ only in pageSize and orderBy", () => {
  const q = (name) => Object.fromEntries(wf.nodes.find((n) => n.name === name).parameters.queryParameters.parameters.map((p) => [p.name, p.value]));
  assert.deepEqual(q("Test A"), { pageSize: "10", orderBy: "updateTime desc" });
  assert.deepEqual(q("Test B"), { pageSize: "50" });
  assert.deepEqual(q("Test C"), { pageSize: "50", orderBy: "updateTime desc" });
});

test("Summary reports review count, token presence and errors per variant", async () => {
  const code = wf.nodes.find((n) => n.name === "Summary").parameters.jsCode;
  const data = {
    "Test A": { reviews: Array(10).fill({}), nextPageToken: "abc", totalReviewCount: 3343 },
    "Test B": { reviews: Array(50).fill({}), totalReviewCount: 3343 },
    "Test C": { error: { message: "403" } },
  };
  const fn = new AsyncFunction("$", code);
  const out = await fn((name) => ({ first: () => ({ json: data[name] }) }));
  assert.deepEqual(out.map((o) => o.json.reviews), [10, 50, undefined]);
  assert.equal(out[0].json.hasNextPageToken, true);
  assert.equal(out[1].json.hasNextPageToken, false);
  assert.equal(out[2].json.error, "403");
});
