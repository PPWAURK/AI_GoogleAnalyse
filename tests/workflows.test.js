import { test } from "node:test";
import assert from "node:assert/strict";
import { buildWorkflowA } from "../scripts/workflow-a.mjs";
import { buildWorkflowB } from "../scripts/workflow-b.mjs";
import { buildWorkflowC } from "../scripts/workflow-c.mjs";
import { buildWorkflowD } from "../scripts/workflow-d.mjs";
import { buildWorkflowE } from "../scripts/workflow-e.mjs";

const ZHAO_ENV = { ZHAO_API_URL: "https://zhao.test/api", REVIEWS_PIPELINE_TOKEN: "pt" };
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const workflows = [buildWorkflowA(), buildWorkflowB(), buildWorkflowC()].map((w) => w.toJSON());

test("every Code node is syntactically valid JavaScript", () => {
  for (const wf of workflows) {
    for (const node of wf.nodes.filter((n) => n.type === "n8n-nodes-base.code")) {
      assert.doesNotThrow(() => new AsyncFunction("$input", "$", "$env", node.parameters.jsCode), `${wf.name} / ${node.name}`);
    }
  }
});

test("all connections reference existing nodes and every non-trigger node is reachable", () => {
  for (const wf of workflows) {
    const names = new Set(wf.nodes.map((n) => n.name));
    const reached = new Set();
    for (const [from, c] of Object.entries(wf.connections)) {
      assert.ok(names.has(from));
      for (const targets of c.main) for (const t of targets) {
        assert.ok(names.has(t.node), `${wf.name}: ${from} -> ${t.node}`);
        reached.add(t.node);
      }
    }
    for (const n of wf.nodes) {
      if (n.type.endsWith("scheduleTrigger")) continue;
      assert.ok(reached.has(n.name), `${wf.name}: ${n.name} is orphaned`);
    }
  }
});

test("Lark search bodies never nest {{ }} inside the outer expression", () => {
  for (const wf of workflows) {
    for (const node of wf.nodes.filter((n) => n.type === "n8n-nodes-base.httpRequest")) {
      const body = node.parameters.jsonBody ?? "";
      const inner = body.slice(3, -3);
      assert.ok(!inner.includes("{{"), `${wf.name} / ${node.name} has nested {{ }}: ${body}`);
    }
  }
});

test("bundled Split Stores script runs against stubbed n8n globals", async () => {
  const node = workflows[0].nodes.find((n) => n.name === "Split Stores");
  const $input = { all: () => [{ json: { code: 0, data: { items: [
    { record_id: "r1", fields: { store_id: [{ type: "text", text: "ZHAO-001" }], collection_mode: "PLACES_API", place_id: [{ type: "text", text: "ChIJ" }], is_active: true } },
  ] } } }] };
  const fn = new AsyncFunction("$input", "$", "$env", node.parameters.jsCode);
  const out = await fn($input, () => ({}), {});
  assert.equal(out[0].json.collection_mode, "PLACES_API");
});

test("bundled Upsert Snapshot script upserts via injected helpers", async () => {
  const node = workflows[0].nodes.find((n) => n.name === "Upsert Snapshot");
  const calls = [];
  const ctx = { helpers: { httpRequest: async (o) => { calls.push(o); return o.url.includes("search") ? { code: 0, data: { items: [], has_more: false } } : { code: 0, data: {} }; } } };
  const nodes = {
    Config: { first: () => ({ json: { larkApiBase: "https://lark", larkAppToken: "app", snapshotsTableId: "snap", storesTableId: "stores" } }) },
    "Lark Token": { first: () => ({ json: { tenant_access_token: "tok" } }) },
    "Current Store": { first: () => ({ json: { record_id: "recStore", store_id: "A" } }) },
  };
  const $input = { first: () => ({ json: { store_id: "A", status: "OK", snapshot: { snapshot_key: "A:2026-10-30", store_id: "A", review_total: 5, average_rating: null } } }) };
  const fn = new AsyncFunction("$input", "$", "$env", node.parameters.jsCode);
  const out = await fn.call(ctx, $input, (name) => nodes[name], ZHAO_ENV);
  assert.equal(out[0].json.snapshot_result, "created");
  assert.equal(calls.length, 3, "search + create snapshot + update store status");
  assert.ok(!("average_rating" in calls[1].body.records[0].fields), "null fields stripped");
  assert.equal(calls[2].body.records[0].fields.last_sync_status, "OK");
});

test("placeholders are present so operators know what to fill in", () => {
  const text = JSON.stringify(workflows);
  assert.match(text, /REPLACE_WITH_BASE_APP_TOKEN/);
  assert.ok(!text.includes("app_secret\":\""), "no secret literal in workflow files");
});

test("review workflows read and write ZHAO's family, not Lark Base", () => {
  for (const build of [buildWorkflowA, buildWorkflowC, buildWorkflowD, buildWorkflowE]) {
    const wf = build().toJSON();
    const text = JSON.stringify(wf);
    const urls = wf.nodes.map((n) => n.parameters.url).filter(Boolean);
    assert.equal(urls.some((u) => u.includes("/bitable/")), false, "no HTTP node reads Lark Base");
    assert.equal(text.includes("larkAppToken"), false);
    assert.equal(/= createLarkClient\(/.test(text), false, "no Code node builds a Lark Base client");
    assert.match(text, /createZhaoClient\(\{ apiBase: \$env\.ZHAO_API_URL/);
  }
  const reader = buildWorkflowA().toJSON().nodes.find((n) => n.name === "Read Active Stores");
  assert.equal(reader.parameters.url, "={{ $env.ZHAO_API_URL }}/google-reviews/pipeline/tables/{{ $('Config').first().json.storesTableId }}/records/search");
});
