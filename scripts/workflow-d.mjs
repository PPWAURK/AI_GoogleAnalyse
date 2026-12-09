import { bundle } from "./bundle.mjs";
import { larkDirect } from "./lark-direct.mjs";
import { CYCLE_CUTOFF_DAY } from "../src/lib/time.js";
import { Workflow, schedule, setConfig, passThrough, code, zhaoSearch, larkToken, loopNode } from "./n8n-nodes.mjs";

const ZHAO_CLIENT_SETUP = `
const cfg = $('Config').first().json;
const http = (o) => this.helpers.httpRequest(o);
const lark = createZhaoClient({ apiBase: $env.ZHAO_API_URL, token: $env.REVIEWS_PIPELINE_TOKEN, http });
`;

export function buildWorkflowD() {
  const wf = new Workflow("ZHAO Reviews | D. AI Monthly Analyst");

  wf.add(
    schedule("Monthly 26th 07:00 Paris", "0 7 26 * *", [0, 300]), // 晚于工作流 C（06:00），保证月度指标已就绪
    setConfig("Config", {
      larkApiBase: "https://open.larksuite.com",
      storesTableId: "stores",
      reviewsTableId: "review_records",
      metricsTableId: "monthly_metrics",
      scorecardTableId: "store_scorecard",
      aiReportsTableId: "ai_reports",
      aiModel: "claude-haiku-5-5", // claude-* 直连 Anthropic（需 ANTHROPIC_API_KEY）；改回 OpenRouter 免费模型可填 nvidia/nemotron-3-ultra-550b-a55b:free
      cutoffDay: CYCLE_CUTOFF_DAY, // 与工作流 C 一致：每月 25 日到下月 25 日
      targetMonth: "", // 留空 = 刚结束的周期；手动补跑时填周期起始月，如 2026-09
    }, [220, 300]),
    code("Resolve Month", bundle(["src/lib/time.js"], `
const cfg = $('Config').first().json;
const cutoffDay = Number(cfg.cutoffDay ?? 0);
const month = cfg.targetMonth ? assertMonth(cfg.targetMonth) : lastCompletedCycle(Date.now(), cutoffDay);
return [{ json: { month, cutoffDay } }];`), [440, 300]),
    larkToken([660, 300]),
    zhaoSearch("Read Active Stores", {
      table: "storesTableId",
      conditions: [{ field_name: "is_active", operator: "is", value: ["true"] }],
    }, [880, 300]),
    code("Split Stores", bundle(["src/nodes/split-stores.js"], "return run($input.all());"), [1100, 300]),
    loopNode("Loop Stores", [1320, 300]),
    passThrough("Current Store", [1540, 400]),
    code("Analyse Store", bundle(["src/nodes/lark-upsert.js", "src/lib/llm.js", "src/nodes/analyse-store.js"], `
const store = $('Current Store').first().json;
const { month, cutoffDay } = $('Resolve Month').first().json;
${ZHAO_CLIENT_SETUP}
// n8n 的 Code 节点没有 fetch：把 httpRequest 包成 fetch 的样子给 llm.js 用
const fetchImpl = async (url, options) => {
  const res = await this.helpers.httpRequest({ method: options.method, url, headers: options.headers, body: options.body, returnFullResponse: true, ignoreHttpStatusErrors: true });
  const body = typeof res.body === 'string' ? JSON.parse(res.body) : res.body;
  return { ok: res.statusCode < 400, status: res.statusCode, statusText: '', json: async () => body };
};
const model = createModelCaller({ OPENROUTER_API_KEY: $env.OPENROUTER_API_KEY, ANTHROPIC_API_KEY: $env.ANTHROPIC_API_KEY, AI_MODEL: cfg.aiModel }, { fetchImpl });
const tables = { reviews: cfg.reviewsTableId, metrics: cfg.metricsTableId, scorecard: cfg.scorecardTableId, reports: cfg.aiReportsTableId };
return [{ json: await analyseStore({ store, month, cutoffDay, lark, tables, callModel: model.call }) }];`), [1760, 400], { onError: "continueRegularOutput" }),
    code("Summarize AI Run", bundle(["src/nodes/summarize-ai-run.js"], `
const month = $('Resolve Month').first().json.month;
return [{ json: run($input.all().map((i) => i.json), month) }];`), [1540, 160]),
    larkDirect("Notify Lark", [1760, 160]),
  );

  wf.chain("Monthly 26th 07:00 Paris", "Config", "Resolve Month", "Lark Token", "Read Active Stores", "Split Stores", "Loop Stores");
  wf.connect("Loop Stores", "Summarize AI Run", 0);
  wf.connect("Loop Stores", "Current Store", 1);
  wf.chain("Current Store", "Analyse Store", "Loop Stores");
  wf.chain("Summarize AI Run", "Notify Lark");
  return wf;
}
