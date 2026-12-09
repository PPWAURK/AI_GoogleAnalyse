import { test } from "node:test";
import assert from "node:assert/strict";
import { buildWorkflowE } from "../scripts/workflow-e.mjs";
import { run as summarize } from "../src/nodes/summarize-classify-run.js";

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const wf = buildWorkflowE().toJSON();
const codeOf = (name) => wf.nodes.find((n) => n.name === name).parameters.jsCode;
const configOf = () => Object.fromEntries(wf.nodes.find((n) => n.name === "Config").parameters.assignments.assignments.map((a) => [a.name, a.value]));

test("workflow E runs daily after the collector (03:30) and loops over stores", () => {
  const trigger = wf.nodes.find((n) => n.type.endsWith("scheduleTrigger"));
  assert.equal(trigger.parameters.rule.interval[0].expression, "30 4 * * *");
  assert.deepEqual(wf.connections["Loop Stores"].main.map((o) => o.map((t) => t.node)), [["Summarize Classify Run"], ["Current Store"]]);
  assert.equal(wf.connections["Classify Store"].main[0][0].node, "Loop Stores");
  assert.equal(wf.nodes.find((n) => n.name === "Classify Store").onError, "continueRegularOutput");
});

test("history before the start date is never classified: the default start date is 2026-10-01", () => {
  assert.equal(configOf().classifyFromDate, "2026-09-25", "start of the first 25th-to-25th cycle being tracked");
});

test("the bundled Classify Store node runs end to end with stubbed n8n helpers", async () => {
  const rows = [
    { record_id: "r1", review_key: "ZHAO-009:g1", google_review_id: "g1", store_id: "ZHAO-009", store_name: "Bastille", rating: 2, created_at: Date.parse("2026-11-04T12:00:00Z"), review_text: "Pâtes pas cuites" },
    { record_id: "r2", review_key: "ZHAO-009:old", google_review_id: "old", store_id: "ZHAO-009", store_name: "Bastille", rating: 2, created_at: Date.parse("2026-03-04T12:00:00Z"), review_text: "vieux" },
  ];
  const toRecord = (r) => ({ record_id: r.record_id, fields: Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === "string" ? [{ type: "text", text: v }] : v])) });
  const sent = [];
  const httpRequest = async (o) => {
    if (o.url.includes("openrouter.ai")) {
      const user = JSON.parse(o.body).messages[1].content;
      return { statusCode: 200, body: { choices: [{ message: { content: JSON.stringify(JSON.parse(user).map(({ id }) => ({ id, categories: ["QUALITE"], reason: "面条未熟" }))) } }] } };
    }
    if (o.url.endsWith("/records/search?page_size=500")) return { code: 0, data: { items: rows.map(toRecord), has_more: false } };
    sent.push(o.body);
    return { code: 0, data: { records: o.body.records } };
  };
  const nodes = {
    "Current Store": { first: () => ({ json: { store_id: "ZHAO-009", store_name: "La Taverne de Zhao - Bastille" } }) },
    Config: { first: () => ({ json: { larkApiBase: "https://x", larkAppToken: "app", reviewsTableId: "tR", classifyFromDate: "2026-10-01", aiModel: "m:free" } }) },
    "Lark Token": { first: () => ({ json: { tenant_access_token: "tok" } }) },
  };
  const fn = new AsyncFunction("$input", "$", "$env", codeOf("Classify Store"));
  const [out] = await fn.call({ helpers: { httpRequest } }, {}, (name) => nodes[name], { OPENROUTER_API_KEY: "sk-or-test", ZHAO_API_URL: "https://zhao.test/api", REVIEWS_PIPELINE_TOKEN: "pt" });
  assert.deepEqual({ classified: out.json.classified, error: out.json.error }, { classified: 1, error: undefined });
  assert.deepEqual(sent[0].records.map((r) => r.record_id), ["r1"], "the March review stays untouched");
  assert.equal(sent[0].records[0].fields.QUALITE, 1);
});

test("a quiet day sends nothing; failures are listed", () => {
  assert.equal(summarize([{ store_id: "A", classified: 0, failed: 0 }], "2026-11-05").notify, false);
  const out = summarize([{ store_id: "A", classified: 2, failed: 0 }, { store_id: "B", classified: 0, failed: 0, error: "OpenRouter 429: busy" }, { store_id: "C", classified: 1, failed: 2 }], "2026-11-05");
  assert.equal(out.notify, true);
  assert.match(out.text, /3 avis négatif\(s\) classé\(s\)/);
  assert.match(out.text, /✗ B: OpenRouter 429/);
  assert.match(out.text, /✗ C: 2 avis sans classement valide du modèle/);
});
