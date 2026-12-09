import { test } from "node:test";
import assert from "node:assert/strict";
import { buildWorkflowD } from "../scripts/workflow-d.mjs";
import { run as summarize } from "../src/nodes/summarize-ai-run.js";

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const wf = buildWorkflowD().toJSON();
const codeOf = (name) => wf.nodes.find((n) => n.name === name).parameters.jsCode;
const configOf = () => Object.fromEntries(wf.nodes.find((n) => n.name === "Config").parameters.assignments.assignments.map((a) => [a.name, a.value]));

test("workflow D runs on the 26th at 07:00, after workflow C, and loops over stores before notifying", () => {
  const trigger = wf.nodes.find((n) => n.type.endsWith("scheduleTrigger"));
  assert.equal(trigger.parameters.rule.interval[0].expression, "0 7 26 * *");
  assert.deepEqual(wf.connections["Loop Stores"].main.map((o) => o.map((t) => t.node)), [["Summarize AI Run"], ["Current Store"]]);
  assert.equal(wf.connections["Analyse Store"].main[0][0].node, "Loop Stores");
  assert.equal(wf.connections["Summarize AI Run"].main[0][0].node, "Notify Lark");
});

test("a failing store never stops the loop", () => {
  assert.equal(wf.nodes.find((n) => n.name === "Analyse Store").onError, "continueRegularOutput");
});

test("Config exposes the five Lark tables and the Claude model, with no secret inside", () => {
  const cfg = configOf();
  for (const key of ["storesTableId", "reviewsTableId", "metricsTableId", "scorecardTableId", "aiReportsTableId"]) assert.ok(cfg[key], key);
  assert.equal(cfg.aiModel, "claude-haiku-5-5");
  assert.ok(!JSON.stringify(wf).includes("sk-"));
  assert.match(codeOf("Analyse Store"), /\$env\.ANTHROPIC_API_KEY/);
});

test("Resolve Month defaults to the previous calendar month and honours targetMonth", async () => {
  const run = async (cfg) => (await new AsyncFunction("$input", "$", "$env", codeOf("Resolve Month"))({}, () => ({ first: () => ({ json: cfg }) }), {}))[0].json.month;
  assert.equal(await run({ targetMonth: "2026-10" }), "2026-10");
  assert.match(await run({ targetMonth: "" }), /^\d{4}-\d{2}$/);
});

test("the bundled Analyse Store node runs end to end with stubbed n8n helpers", async () => {
  const oct = Date.parse("2026-10-10T12:00:00Z");
  const tables = {
    tR: [{ record_id: "r1", review_key: "ZHAO-009:g1", google_review_id: "g1", store_id: "ZHAO-009", rating: 2, created_at: oct, review_text: "Pâtes pas cuites" }],
    tM: [], tS: [], tA: [],
  };
  const sent = { updates: [], creates: [] };
  const lark = (table, body) => ({ code: 0, data: { items: tables[table].map((r) => ({ record_id: r.record_id ?? "x", fields: Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === "string" ? [{ type: "text", text: v }] : v])) })), has_more: false } });
  const httpRequest = async (o) => {
    if (o.url.includes("openrouter.ai")) {
      const system = JSON.parse(o.body).messages[0].content;
      const user = JSON.parse(o.body).messages[1].content;
      const content = system.includes("月度差评分析")
        ? JSON.stringify({ summary: "出品问题。", negative_topics: [{ topic: "没熟", refs: ["R1"] }], hypotheses: [], recommendations: [{ action: "自检", owner: "厨房", refs: ["R1"] }], confidence: "LOW" })
        : JSON.stringify(JSON.parse(user).map(({ id }) => ({ id, categories: ["QUALITE"], reason: "面条未熟" })));
      return { statusCode: 200, body: { choices: [{ message: { content } }] } };
    }
    const m = o.url.match(/tables\/(\w+)\/records\/(search|batch_update|batch_create)/);
    if (m[2] === "search") return lark(m[1]);
    (m[2] === "batch_update" ? sent.updates : sent.creates).push([m[1], o.body]);
    return { code: 0, data: { records: o.body.records } };
  };
  const nodes = {
    "Current Store": { first: () => ({ json: { store_id: "ZHAO-009", store_name: "La Taverne de Zhao - Bastille" } }) },
    "Resolve Month": { first: () => ({ json: { month: "2026-10" } }) },
    Config: { first: () => ({ json: { larkApiBase: "https://x", larkAppToken: "app", reviewsTableId: "tR", metricsTableId: "tM", scorecardTableId: "tS", aiReportsTableId: "tA", aiModel: "m:free" } }) },
    "Lark Token": { first: () => ({ json: { tenant_access_token: "tok" } }) },
  };
  const fn = new AsyncFunction("$input", "$", "$env", codeOf("Analyse Store"));
  const [out] = await fn.call({ helpers: { httpRequest } }, {}, (name) => nodes[name], { OPENROUTER_API_KEY: "sk-or-test", ZHAO_API_URL: "https://zhao.test/api", REVIEWS_PIPELINE_TOKEN: "pt" });
  assert.deepEqual({ classified: out.json.classified, report: out.json.report, error: out.json.error }, { classified: 1, report: "created", error: undefined });
  assert.deepEqual(sent.updates[0][1].records[0].fields.classification, ["QUALITE"]);
  assert.equal(sent.creates[0][1].records[0].fields.status, "REVIEW");
});

test("summarize lists failures and reminds reviewers that reports are drafts", () => {
  const { text, failed } = summarize([
    { store_id: "A", report: "created", classified: 3 },
    { store_id: "B", report: "failed", classified: 0, error: "OpenRouter 429: busy" },
    { store_id: "C", report: "skipped", classified: 0 },
  ], "2026-10");
  assert.equal(failed, 1);
  assert.match(text, /1 créé\(s\).*1 ignoré\(s\).*1 en échec.*3 avis négatif\(s\) classé\(s\)/);
  assert.match(text, /✗ B: OpenRouter 429/);
  assert.match(text, /REVIEW/);
});

test("every workflow notifies by private message to LARK_NOTIFY_EMAIL, never through a webhook", async () => {
  const { buildWorkflowA } = await import("../scripts/workflow-a.mjs");
  const { buildWorkflowB } = await import("../scripts/workflow-b.mjs");
  const { buildWorkflowC } = await import("../scripts/workflow-c.mjs");
  for (const [label, build, nodeName] of [["A", buildWorkflowA, "Notify Lark"], ["B", buildWorkflowB, "Send Reminder"], ["C", buildWorkflowC, "Notify Lark"], ["D", buildWorkflowD, "Notify Lark"]]) {
    const json = build().toJSON();
    assert.ok(!JSON.stringify(json).includes("LARK_WEBHOOK_URL"), `${label} no longer needs a webhook`);
    const calls = [];
    const nodes = { Config: { first: () => ({ json: { larkApiBase: "https://x" } }) }, "Lark Token": { first: () => ({ json: { tenant_access_token: "tok" } }) } };
    const jsCode = json.nodes.find((n) => n.name === nodeName).parameters.jsCode;
    const fn = new AsyncFunction("$input", "$", "$env", jsCode);
    const httpRequest = async (o) => { calls.push(o); return { code: 0 }; };
    const [out] = await fn.call({ helpers: { httpRequest } }, { first: () => ({ json: { text: `hello ${label}` } }) }, (name) => nodes[name], { LARK_NOTIFY_EMAIL: "Me@zhao.fr" });
    assert.equal(out.json.sent, 1, label);
    assert.equal(calls[0].body.receive_id, "me@zhao.fr");
    assert.match(calls[0].body.content, new RegExp(`hello ${label}`));
    await assert.rejects(() => fn.call({ helpers: { httpRequest } }, { first: () => ({ json: { text: "t" } }) }, (name) => nodes[name], {}), /LARK_NOTIFY_EMAIL/);
  }
});

test("Config carries the 25th cutoff and Analyse Store receives it", () => {
  assert.equal(configOf().cutoffDay, 25);
  assert.match(codeOf("Analyse Store"), /cutoffDay/);
  assert.match(codeOf("Resolve Month"), /cutoffDay/);
});
