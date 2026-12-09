import { bundle } from "./bundle.mjs";
import { larkDirect } from "./lark-direct.mjs";
import { Workflow, schedule, setConfig, passThrough, code, ifNode, zhaoSearch, larkToken, loopNode } from "./n8n-nodes.mjs";

export function buildWorkflowE() {
  const wf = new Workflow("ZHAO Reviews | E. Daily Review Classifier");

  wf.add(
    schedule("Daily 04:30 Paris", "30 4 * * *", [0, 300]), // 晚于工作流 A（03:30 采集）
    setConfig("Config", {
      larkApiBase: "https://open.larksuite.com",
      storesTableId: "stores",
      reviewsTableId: "review_records",
      classifyFromDate: "2026-09-25", // 只分类这一天及之后的差评（2026-09 周期的起点），更早的历史差评不动
      aiModel: "claude-haiku-5-5", // claude-* 直连 Anthropic（需 ANTHROPIC_API_KEY）；改回 OpenRouter 免费模型可填 nvidia/nemotron-3-ultra-550b-a55b:free
    }, [220, 300]),
    larkToken([440, 300]),
    zhaoSearch("Read Active Stores", {
      table: "storesTableId",
      conditions: [{ field_name: "is_active", operator: "is", value: ["true"] }],
    }, [660, 300]),
    code("Split Stores", bundle(["src/nodes/split-stores.js"], "return run($input.all());"), [880, 300]),
    loopNode("Loop Stores", [1100, 300]),
    passThrough("Current Store", [1320, 400]),
    code("Classify Store", bundle(["src/nodes/lark-upsert.js", "src/lib/llm.js", "src/nodes/classify-store.js"], `
const store = $('Current Store').first().json;
const cfg = $('Config').first().json;
const lark = createZhaoClient({ apiBase: $env.ZHAO_API_URL, token: $env.REVIEWS_PIPELINE_TOKEN, http: (o) => this.helpers.httpRequest(o) });
// n8n 的 Code 节点没有 fetch：把 httpRequest 包成 fetch 的样子给 llm.js 用
const fetchImpl = async (url, options) => {
  const res = await this.helpers.httpRequest({ method: options.method, url, headers: options.headers, body: options.body, returnFullResponse: true, ignoreHttpStatusErrors: true, timeout: options.timeoutMs });
  const body = typeof res.body === 'string' ? JSON.parse(res.body) : res.body;
  return { ok: res.statusCode < 400, status: res.statusCode, statusText: '', json: async () => body };
};
const model = createModelCaller({ OPENROUTER_API_KEY: $env.OPENROUTER_API_KEY, ANTHROPIC_API_KEY: $env.ANTHROPIC_API_KEY, AI_MODEL: cfg.aiModel }, { fetchImpl, budgetMs: 45000 }); // Code 节点 60 秒上限，留余量写回数据
return [{ json: await classifyStoreReviews({ store, fromDate: cfg.classifyFromDate, lark, table: cfg.reviewsTableId, callModel: model.call }) }];`), [1540, 400], { onError: "continueRegularOutput" }),
    code("Summarize Classify Run", bundle(["src/nodes/summarize-classify-run.js"], `
const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
const storeIds = $('Split Stores').all().map((i) => i.json.store_id);
// n8n 强制中断的节点只返回 {error}，不带门店：按循环顺序补回 store_id
const results = $input.all().map((i, idx) => ({ store_id: storeIds[idx], ...i.json }));
return [{ json: run(results, today) }];`), [1320, 160]),
    ifNode("Needs Notification?", "={{ $json.notify }}", [1540, 160]),
    larkDirect("Notify Lark", [1760, 100]),
  );

  wf.chain("Daily 04:30 Paris", "Config", "Lark Token", "Read Active Stores", "Split Stores", "Loop Stores");
  wf.connect("Loop Stores", "Summarize Classify Run", 0);
  wf.connect("Loop Stores", "Current Store", 1);
  wf.chain("Current Store", "Classify Store", "Loop Stores");
  wf.chain("Summarize Classify Run", "Needs Notification?");
  wf.connect("Needs Notification?", "Notify Lark", 0);
  return wf;
}
