// 为每家店生成某个月的 AI 差评分析报告，写入 AI_Reports（状态 REVIEW，等待总部/店长审核）。
//   预览（只读 Lark，不调用模型）：npm run reports:ai:dry
//   正式运行：npm run reports:ai            指定月份：-- --month 2026-09      只跑一家店：-- --store ZHAO-009
// 已被审核为 APPROVED 的报告不会被覆盖。
import { generateReport } from "../src/nodes/ai-report.js";
import { createModelCaller } from "../src/lib/llm.js";
import { cleanFields, createLarkClient } from "../src/nodes/lark-upsert.js";
import { CYCLE_CUTOFF_DAY, cycleLabel, cycleMonthOf, lastCompletedCycle, previousMonth } from "../src/lib/time.js";

const args = process.argv.slice(2);
const DRY_RUN = args.includes("--dry-run");
const argValue = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
const MONTH = argValue("--month") ?? lastCompletedCycle(Date.now(), CYCLE_CUTOFF_DAY);
const ONLY_STORE = argValue("--store");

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

const cycleOf = (ms) => cycleMonthOf(Number(ms), CYCLE_CUTOFF_DAY);

async function main() {
  const apiBase = process.env.LARK_API_BASE || "https://open.larksuite.com";
  const lark = createLarkClient({ apiBase, appToken: requireEnv("LARK_APP_TOKEN"), token: await tenantToken(apiBase), http });
  const tables = {
    stores: requireEnv("LARK_STORES_TABLE_ID"), metrics: requireEnv("LARK_METRICS_TABLE_ID"),
    scorecard: requireEnv("LARK_SCORECARD_TABLE_ID"), reviews: requireEnv("LARK_REVIEWS_TABLE_ID"), reports: requireEnv("LARK_AI_REPORTS_TABLE_ID"),
  };
  const [stores, metrics, scorecards, allReviews, reports] = await Promise.all(
    [tables.stores, tables.metrics, tables.scorecard, tables.reviews, tables.reports].map((t) => lark.search(t, [])),
  );
  const prev = previousMonth(MONTH);
  const keyed = (rows, field) => new Map(rows.filter((r) => r[field]).map((r) => [r[field], r]));
  const metricsByKey = keyed(metrics, "month_key");
  const scoreByKey = keyed(scorecards, "score_key");
  const reportsByKey = keyed(reports, "report_key");
  const activeStores = stores.filter((s) => s.store_id && s.is_active === true && (!ONLY_STORE || s.store_id === ONLY_STORE));

  const jobs = activeStores.map((store) => ({
    store,
    data: {
      metrics: metricsByKey.get(`${store.store_id}:${MONTH}`) ?? null,
      prev: metricsByKey.get(`${store.store_id}:${prev}`) ?? null,
      score: scoreByKey.get(`${store.store_id}:${MONTH}`) ?? null,
      reviews: allReviews.filter((r) => r.store_id === store.store_id && r.created_at && cycleOf(r.created_at) === MONTH)
        .sort((a, b) => Number(a.created_at) - Number(b.created_at)),
    },
  }));

  const unclassified = jobs.reduce((n, j) => n + j.data.reviews.filter((r) => !r.classification?.length).length, 0);
  console.log(`${MONTH}：${jobs.length} 家店，差评 ${jobs.reduce((n, j) => n + j.data.reviews.length, 0)} 条（其中未分类 ${unclassified} 条）。`);
  if (unclassified > 0) console.log("提示：有差评还没分类，先运行 npm run classify:reviews 报告会更准确。");
  if (DRY_RUN) {
    for (const { store, data } of jobs) console.log(`  ${store.store_id}  差评 ${data.reviews.length}  ${data.metrics ? "有月度指标" : "缺月度指标"}  ${data.score ? "有评分卡" : "缺评分卡"}`);
    return;
  }

  const model = createModelCaller(process.env);
  console.log(`使用模型：${model.model}\n`);
  let created = 0, updated = 0, skipped = 0;
  const failed = [];
  for (const { store, data } of jobs) {
    const key = `${store.store_id}:${MONTH}`;
    const existing = reportsByKey.get(key);
    if (existing?.status === "APPROVED") { skipped += 1; console.log(`  ${key} 已审核通过，跳过`); continue; }
    try {
      const row = { ...(await generateReport(store, MONTH, data, model.call)), cycle_label: cycleLabel(MONTH, CYCLE_CUTOFF_DAY) };
      const fields = cleanFields(row);
      if (existing) { await lark.batchUpdate(tables.reports, [{ record_id: existing.record_id, fields }]); updated += 1; }
      else { await lark.batchCreate(tables.reports, [{ fields }]); created += 1; }
      console.log(`  ${key} 已生成（差评 ${data.reviews.length} 条，置信度 ${row.confidence}）`);
    } catch (err) {
      failed.push(key);
      console.log(`  ${key} 失败：${err.message}`);
    }
  }
  console.log(`\n完成：新增 ${created}，更新 ${updated}，跳过 ${skipped}，失败 ${failed.length}。`);
  if (failed.length > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(`\n失败：${err.message}`);
  process.exitCode = 1;
});
