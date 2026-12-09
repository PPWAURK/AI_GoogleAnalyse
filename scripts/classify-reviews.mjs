// 用 Claude 把 Review_Records 里还没分类的差评归入 6 类原因，写回 classification 和 ai_reason。
//   预览（只读 Lark，不调用模型）：npm run classify:reviews:dry
//   正式运行（.env 里有 OPENROUTER_API_KEY 用 OpenRouter，否则用 ANTHROPIC_API_KEY）：npm run classify:reviews
//   重新分类已分类过的（比如改了规则）：加 --redo
//   只处理某段日期：-- --from 2026-09-25 --to 2026-10-25
//   只处理某个月：npm run classify:reviews -- --month 2026-10      试跑几条：-- --limit 5
import { CATEGORIES, NO_TEXT_RESULT, classifyReviews, reasonFields, selectUnclassified } from "../src/nodes/ai-classify.js";
import { createModelCaller } from "../src/lib/llm.js";
import { feedbackExamples } from "../src/nodes/feedback.js";
import { createLarkClient } from "../src/nodes/lark-upsert.js";
import { CYCLE_CUTOFF_DAY, cycleMonthOf } from "../src/lib/time.js";

const args = process.argv.slice(2);
const DRY_RUN = args.includes("--dry-run");
const argValue = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
const MONTH = argValue("--month");
const REDO = args.includes("--redo");
const LIMIT = argValue("--limit") ? Number(argValue("--limit")) : Infinity;
const WRITE_BATCH = 100;

function requireEnv(name) {
  const value = process.env[name];
  if (!value || value.includes("xxxx")) throw new Error(`请在 .env 里填写 ${name}`);
  return value;
}

async function http({ method, url, headers, body }) {
  const res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return res.json();
}

async function tenantToken(apiBase) {
  const res = await http({
    method: "POST",
    url: `${apiBase}/open-apis/auth/v3/tenant_access_token/internal`,
    headers: { "Content-Type": "application/json" },
    body: { app_id: requireEnv("LARK_APP_ID"), app_secret: requireEnv("LARK_APP_SECRET") },
  });
  if (res.code !== 0) throw new Error(`Lark ${res.code}: ${res.msg}`);
  return res.tenant_access_token;
}

/** 确保 classification 有 6 个选项、并且存在 ai_reason 文本字段（缺什么补什么）。 */
async function ensureFields(apiBase, appToken, tableId, token) {
  const url = `${apiBase}/open-apis/bitable/v1/apps/${appToken}/tables/${tableId}/fields`;
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const call = async (method, path, body) => {
    const res = await http({ method, url: `${url}${path}`, headers, body });
    if (res.code !== 0) throw new Error(`Lark ${method} fields${path} -> ${res.code}: ${res.msg}`);
    return res.data;
  };
  const fields = (await call("GET", "?page_size=100")).items;
  const classification = fields.find((f) => f.field_name === "classification");
  if (!classification) throw new Error("Review_Records 里找不到 classification 字段");
  const have = new Set((classification.property?.options ?? []).map((o) => o.name));
  if (CATEGORIES.some((c) => !have.has(c))) {
    const options = [...(classification.property?.options ?? []).map((o) => ({ name: o.name })), ...CATEGORIES.filter((c) => !have.has(c)).map((name) => ({ name }))];
    await call("PUT", `/${classification.field_id}`, { field_name: "classification", type: classification.type, property: { options } });
    console.log("已为 classification 补全 6 个选项。");
  }
  for (const name of CATEGORIES.filter((c) => !fields.some((f) => f.field_name === c))) {
    await call("POST", "", { field_name: name, type: 2, property: { formatter: "0" } }); // 整数显示
    console.log(`已新建数字字段 ${name}。`);
  }
  if (!fields.some((f) => f.field_name === "ai_reason")) {
    await call("POST", "", { field_name: "ai_reason", type: 1 });
    console.log("已新建文本字段 ai_reason。");
  }
}

const FROM = argValue("--from"); // YYYY-MM-DD，含
const TO = argValue("--to"); // YYYY-MM-DD，不含
const parisDate = (ms) => new Date(ms).toLocaleDateString("sv", { timeZone: "Europe/Paris" });
const inRange = (row) => {
  const date = parisDate(Number(row.created_at));
  return (!MONTH || cycleMonthOf(Number(row.created_at), CYCLE_CUTOFF_DAY) === MONTH) && (!FROM || date >= FROM) && (!TO || date < TO);
};

async function main() {
  const apiBase = process.env.LARK_API_BASE || "https://open.larksuite.com";
  const appToken = requireEnv("LARK_APP_TOKEN");
  const tableId = requireEnv("LARK_REVIEWS_TABLE_ID");
  const token = await tenantToken(apiBase);
  const lark = createLarkClient({ apiBase, appToken, token, http });

  const rows = (await lark.search(tableId, [])).filter((r) => r.review_key && inRange(r));
  const { todo, noText, alreadyDone } = selectUnclassified(rows, { redo: REDO });
  const batch = todo.slice(0, LIMIT);
  console.log(`${[MONTH, FROM && `从 ${FROM}`, TO && `到 ${TO}`].filter(Boolean).join(" ") || "全部月份"}：差评 ${rows.length} 条，已分类 ${alreadyDone}，仅评分无文字 ${noText.length}（直接归 INDISPONIBLE），待 AI 分类 ${todo.length}，本次处理 ${batch.length}。`);
  if (DRY_RUN || (batch.length === 0 && noText.length === 0)) return;

  const model = createModelCaller(process.env);
  const examples = feedbackExamples(await lark.search(tableId, [{ field_name: "reviewer_categories", operator: "isNotEmpty", value: [] }]));
  console.log(`使用模型：${model.model}`);
  await ensureFields(apiBase, appToken, tableId, token);
  const { results, failed } = batch.length > 0 ? await classifyReviews(batch, model.call, { examples }) : { results: [], failed: [] };
  const idToRecord = new Map([...batch, ...noText].map((r) => [r.google_review_id, r.record_id]));
  const noTextResults = noText.map((r) => ({ id: r.google_review_id, ...NO_TEXT_RESULT }));
  const allResults = [...results, ...noTextResults];
  const updates = allResults.map((r) => ({ record_id: idToRecord.get(r.id), fields: { classification: r.categories, ai_reason: r.reason, ...reasonFields(r.categories) } }));
  let written = 0;
  for (let i = 0; i < updates.length; i += WRITE_BATCH) written += await lark.batchUpdate(tableId, updates.slice(i, i + WRITE_BATCH));

  const counts = Object.fromEntries(CATEGORIES.map((c) => [c, allResults.filter((r) => r.categories.includes(c)).length]));
  console.log(`\n完成：写入 ${written} 条。`, counts);
  if (failed.length > 0) {
    console.log(`有 ${failed.length} 条模型没有给出有效分类，下次运行会自动重试：`, failed.join(", "));
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`\n失败：${err.message}`);
  process.exitCode = 1;
});
