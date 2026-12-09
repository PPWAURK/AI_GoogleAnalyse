import { bundle } from "./bundle.mjs";
import { larkDirect } from "./lark-direct.mjs";
import { CYCLE_CUTOFF_DAY } from "../src/lib/time.js";
import { Workflow, schedule, setConfig, code, ifNode, zhaoSearch, larkToken } from "./n8n-nodes.mjs";

const collectPages = (name, position) => code(name, "return [{ json: { pages: $input.all().map((i) => i.json) } }];", position);

export function buildWorkflowC() {
  const wf = new Workflow("ZHAO Reviews | C. Monthly KPI & Scorecard");
  wf.add(
    schedule("Monthly 26th 06:00 Paris", "0 6 26 * *", [0, 300]),
    schedule("Daily 05:00 Paris", "0 5 * * *", [0, 480]), // 每天刷新进行中的周期（在工作流 A 采集之后），不发通知
    setConfig("Config", {
      larkApiBase: "https://open.larksuite.com",
      storesTableId: "stores",
      snapshotsTableId: "snapshots",
      dailyTableId: "review_daily",
      reviewsTableId: "review_records",
      metricsTableId: "monthly_metrics",
      scorecardTableId: "store_scorecard",
      cutoffDay: CYCLE_CUTOFF_DAY, // 统计周期截止日：25 = 每月 25 日到下月 25 日；0 = 自然月
      targetMonth: "", // 留空 = 刚结束的周期；手动补算时填周期起始月，如 2026-10
    }, [220, 300]),
    code("Resolve Month", bundle(["src/lib/time.js"], `
const cfg = $('Config').first().json;
const cutoffDay = Number(cfg.cutoffDay ?? 0);
const daily = $('Daily 05:00 Paris').isExecuted; // 每日运行算进行中的周期，每月运行算刚结束的周期
const month = cfg.targetMonth ? assertMonth(cfg.targetMonth) : daily ? cycleMonthOf(Date.now(), cutoffDay) : lastCompletedCycle(Date.now(), cutoffDay);
const prev = previousMonth(month);
const snapCut = cutoffDay === 0 ? 0 : cutoffDay + 1;
const { startMs: snapStartMs } = cycleRange(prev, snapCut);
const { endMs: snapEndMs } = cycleRange(month, snapCut);
const { startMs: revStartMs, endMs: revEndMs } = cycleRange(month, cutoffDay);
return [{ json: { daily, month, prev, cutoffDay, snapStartMs: String(snapStartMs), snapEndMs: String(snapEndMs), revStartMs: String(revStartMs), revEndMs: String(revEndMs) } }];`), [440, 300]),
    larkToken([660, 300]),
    zhaoSearch("Read Stores", {
      table: "storesTableId",
      conditions: [{ field_name: "is_active", operator: "is", value: ["true"] }],
      fieldNames: ["store_id", "store_name", "collection_mode", "is_active", "region", "monthly_review_target"],
    }, [880, 300]),
    collectPages("Collect Stores", [1100, 300]),
    // Lark 日期字段不支持「大于等于」筛选，这里整表读出，由 Compute Metrics 按统计周期自己筛
    zhaoSearch("Read Snapshots", {
      table: "snapshotsTableId",
      conditions: [],
      fieldNames: ["snapshot_key", "store_id", "observed_date", "review_total", "average_rating", "source", "capture_status"],
    }, [1320, 300]),
    collectPages("Collect Snapshots", [1540, 300]),
    zhaoSearch("Read Daily Counts In Cycle", {
      table: "dailyTableId",
      conditions: [],
      fieldNames: ["store_id", "review_date", "total_count", "negative_count"],
    }, [1760, 300]),
    code("Compute Metrics", bundle(["src/nodes/lark-upsert.js", "src/nodes/compute-monthly-metrics.js"], `
const cfg = $('Config').first().json;
const http = (o) => this.helpers.httpRequest(o);
const client = createZhaoClient({ apiBase: $env.ZHAO_API_URL, token: $env.REVIEWS_PIPELINE_TOKEN, http });
const { month, cutoffDay } = $('Resolve Month').first().json;
const storePages = $('Collect Stores').first().json.pages;
const snapshotPages = $('Collect Snapshots').first().json.pages;
const { startMs, endMs } = cycleRange(month, cutoffDay);
// 审核员手改过门店的评论：按 review_key 前缀对比 store_id，修正「按创建日期新增」
// Lark 日期字段不支持「大于等于」筛选（InvalidFilter），整表读这几列再按周期筛
const reviews = (await client.search(cfg.reviewsTableId, [], ['review_key', 'store_id', 'rating', 'created_at']))
  .filter((r) => Number(r.created_at) >= startMs && Number(r.created_at) < endMs);
return [{ json: run(storePages, snapshotPages, $input.all(), month, Date.now(), cutoffDay, reviews) }];`), [1980, 300]),
    code("Upsert Metrics", bundle(["src/nodes/lark-upsert.js"], `
const cfg = $('Config').first().json;
const http = (o) => this.helpers.httpRequest(o);
const client = createZhaoClient({ apiBase: $env.ZHAO_API_URL, token: $env.REVIEWS_PIPELINE_TOKEN, http });
const { month, rows, summary } = $input.first().json;
let created = 0, updated = 0;
for (const row of rows) {
  const r = await client.upsertByKey(cfg.metricsTableId, 'month_key', cleanFields(row));
  if (r === 'created') created += 1; else updated += 1;
}
const ranking = rows.filter((r) => r.net_growth !== null).sort((a, b) => b.net_growth - a.net_growth).slice(0, 5)
  .map((r, i) => \`\${i + 1}. \${r.store_id} +\${r.net_growth}\${r.growth_rate !== null ? ' (' + (r.growth_rate * 100).toFixed(1) + '%)' : ''}\`);
const text = [
  \`[Avis Google – indicateurs mensuels] \${month}\`,
  \`Restaurants : \${summary.stores}, dont \${summary.covered} avec données (couverture \${summary.coverage === null ? 'N/A' : (summary.coverage * 100).toFixed(0) + ' %'}) ; \${summary.total_end} avis au total, croissance nette du mois \${summary.total_net_growth}.\`,
  ranking.length ? 'Top 5 croissance nette :' : '',
  ...ranking,
  summary.missing.length ? \`Relevés manquants : \${summary.missing.join(', ')}\` : '',
  \`Monthly_Metrics : \${created} ligne(s) créée(s), \${updated} mise(s) à jour.\`,
].filter(Boolean).join('\\n');
return [{ json: { month, created, updated, text } }];`), [2200, 300]),
    code("Compute Scorecard", bundle(["src/nodes/lark-upsert.js", "src/nodes/compute-scorecard.js"], `
const cfg = $('Config').first().json;
const http = (o) => this.helpers.httpRequest(o);
const client = createZhaoClient({ apiBase: $env.ZHAO_API_URL, token: $env.REVIEWS_PIPELINE_TOKEN, http });
const { month, cutoffDay } = $('Resolve Month').first().json;
const storePages = $('Collect Stores').first().json.pages;
const { startMs, endMs } = cycleRange(month, cutoffDay);
// 审核员手改过门店的评论：Review_Daily 按收集时的门店计数，这里按 review_key 前缀对比 store_id 修正
// Lark 日期字段不支持「大于等于」筛选（InvalidFilter），整表读这几列再按周期筛
const reviews = (await client.search(cfg.reviewsTableId, [], ['review_key', 'store_id', 'rating', 'created_at']))
  .filter((r) => Number(r.created_at) >= startMs && Number(r.created_at) < endMs);
return [{ json: run(storePages, $('Read Daily Counts In Cycle').all(), month, cutoffDay, Date.now(), reviews) }];`), [2420, 300]),
    code("Upsert Scorecard", bundle(["src/nodes/lark-upsert.js"], `
const cfg = $('Config').first().json;
const http = (o) => this.helpers.httpRequest(o);
const client = createZhaoClient({ apiBase: $env.ZHAO_API_URL, token: $env.REVIEWS_PIPELINE_TOKEN, http });
const { month, rows } = $input.first().json;
let created = 0, updated = 0;
for (const row of rows) {
  const r = await client.upsertByKey(cfg.scorecardTableId, 'score_key', cleanFields(row), { clear: ['completion_met', 'completion_mid', 'completion_low'] });
  if (r === 'created') created += 1; else updated += 1;
}
const lines = rows.map((r) => \`\${r.store_id}: \${r.new_reviews}\${r.review_target !== null ? '/' + r.review_target : ''} nouveaux avis, \${r.negative_count} négatif(s), score Google \${r.google_score >= 0 ? '+' : ''}\${r.google_score}\`);
const text = [
  $('Upsert Metrics').first().json.text,
  '',
  \`[Score des restaurants (partie Google)] \${month}\`,
  ...lines,
  'Les points « cas » et le score total sont calculés par les formules de Store_Scorecard.',
  \`Store_Scorecard : \${created} ligne(s) créée(s), \${updated} mise(s) à jour.\`,
].join('\\n');
return [{ json: { month, created, updated, text } }];`), [2640, 300]),
    ifNode("Monthly Run?", "={{ !$('Resolve Month').first().json.daily }}", [2860, 300]),
    larkDirect("Notify Lark", [3080, 300]),
  );
  wf.chain("Monthly 26th 06:00 Paris", "Config", "Resolve Month", "Lark Token", "Read Stores", "Collect Stores",
    "Read Snapshots", "Collect Snapshots", "Read Daily Counts In Cycle", "Compute Metrics", "Upsert Metrics", "Compute Scorecard", "Upsert Scorecard", "Monthly Run?");
  wf.chain("Daily 05:00 Paris", "Config");
  wf.connect("Monthly Run?", "Notify Lark", 0);
  return wf;
}
