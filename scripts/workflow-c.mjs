import { bundle } from "./bundle.mjs";
import { Workflow, schedule, setConfig, code, larkSearch, larkToken, larkWebhook } from "./n8n-nodes.mjs";

const collectPages = (name, position) => code(name, "return [{ json: { pages: $input.all().map((i) => i.json) } }];", position);

export function buildWorkflowC() {
  const wf = new Workflow("ZHAO Reviews | C. Monthly KPI Aggregator");
  wf.add(
    schedule("Monthly 1st 06:00 Paris", "0 6 1 * *", [0, 300]),
    setConfig("Config", {
      larkApiBase: "https://open.larksuite.com",
      larkAppToken: "REPLACE_WITH_BASE_APP_TOKEN",
      storesTableId: "REPLACE_WITH_STORES_TABLE_ID",
      snapshotsTableId: "REPLACE_WITH_SNAPSHOTS_TABLE_ID",
      reviewsTableId: "REPLACE_WITH_REVIEW_RECORDS_TABLE_ID",
      metricsTableId: "REPLACE_WITH_MONTHLY_METRICS_TABLE_ID",
      targetMonth: "",
    }, [220, 300]),
    code("Resolve Month", bundle(["src/lib/time.js"], `
const cfg = $('Config').first().json;
const month = cfg.targetMonth ? assertMonth(cfg.targetMonth) : previousMonth(parisMonthString(Date.now()));
const prev = previousMonth(month);
const { startMs: snapStartMs } = parisMonthRange(prev);
const { startMs: revStartMs, endMs } = parisMonthRange(month);
return [{ json: { month, prev, snapStartMs: String(snapStartMs), snapEndMs: String(endMs), revStartMs: String(revStartMs), revEndMs: String(endMs) } }];`), [440, 300]),
    larkToken([660, 300]),
    larkSearch("Read Stores", {
      table: "storesTableId",
      conditions: [{ field_name: "is_active", operator: "is", value: ["true"] }],
      fieldNames: ["store_id", "store_name", "collection_mode", "is_active", "region"],
    }, [880, 300]),
    collectPages("Collect Stores", [1100, 300]),
    larkSearch("Read Snapshots", {
      table: "snapshotsTableId",
      conditions: [
        { field_name: "observed_date", operator: "isGreaterEqual", value: ["ExactDate", "={{ $('Resolve Month').first().json.snapStartMs }}"] },
        { field_name: "observed_date", operator: "isLess", value: ["ExactDate", "={{ $('Resolve Month').first().json.snapEndMs }}"] },
      ],
      fieldNames: ["snapshot_key", "store_id", "observed_date", "review_total", "average_rating", "source", "capture_status"],
    }, [1320, 300]),
    collectPages("Collect Snapshots", [1540, 300]),
    larkSearch("Read Reviews In Month", {
      table: "reviewsTableId",
      conditions: [
        { field_name: "created_at", operator: "isGreaterEqual", value: ["ExactDate", "={{ $('Resolve Month').first().json.revStartMs }}"] },
        { field_name: "created_at", operator: "isLess", value: ["ExactDate", "={{ $('Resolve Month').first().json.revEndMs }}"] },
      ],
      fieldNames: ["store_id", "created_at"],
    }, [1760, 300]),
    code("Compute Metrics", bundle(["src/nodes/compute-monthly-metrics.js"], `
const month = $('Resolve Month').first().json.month;
const storePages = $('Collect Stores').first().json.pages;
const snapshotPages = $('Collect Snapshots').first().json.pages;
return [{ json: run(storePages, snapshotPages, $input.all(), month, Date.now()) }];`), [1980, 300]),
    code("Upsert Metrics", bundle(["src/nodes/lark-upsert.js"], `
const cfg = $('Config').first().json;
const token = $('Lark Token').first().json.tenant_access_token;
const http = (o) => this.helpers.httpRequest(o);
const client = createLarkClient({ apiBase: cfg.larkApiBase, appToken: cfg.larkAppToken, token, http });
const { month, rows, summary } = $input.first().json;
let created = 0, updated = 0;
for (const row of rows) {
  const r = await client.upsertByKey(cfg.metricsTableId, 'month_key', cleanFields(row));
  if (r === 'created') created += 1; else updated += 1;
}
const ranking = rows.filter((r) => r.net_growth !== null).sort((a, b) => b.net_growth - a.net_growth).slice(0, 5)
  .map((r, i) => \`\${i + 1}. \${r.store_id} +\${r.net_growth}\${r.growth_rate !== null ? ' (' + (r.growth_rate * 100).toFixed(1) + '%)' : ''}\`);
const text = [
  \`【Google 评论月度指标】\${month}\`,
  \`门店 \${summary.stores}，有效 \${summary.covered}，覆盖率 \${summary.coverage === null ? 'N/A' : (summary.coverage * 100).toFixed(0) + '%'}；累计评论 \${summary.total_end}，本月净增 \${summary.total_net_growth}。\`,
  ranking.length ? '净增长 Top 5：' : '',
  ...ranking,
  summary.missing.length ? \`缺失快照：\${summary.missing.join(', ')}\` : '',
  \`Monthly_Metrics 新增 \${created} 行，更新 \${updated} 行。\`,
].filter(Boolean).join('\\n');
return [{ json: { month, created, updated, text } }];`), [2200, 300]),
    larkWebhook("Notify Lark", "$json.text", [2420, 300]),
  );
  wf.chain("Monthly 1st 06:00 Paris", "Config", "Resolve Month", "Lark Token", "Read Stores", "Collect Stores",
    "Read Snapshots", "Collect Snapshots", "Read Reviews In Month", "Compute Metrics", "Upsert Metrics", "Notify Lark");
  return wf;
}
