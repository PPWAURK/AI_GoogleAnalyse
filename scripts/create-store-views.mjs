// 为每家店在指定数据表里建一个按 store_id 筛选的视图（表头一排标签页）。
//   Review_Records（差评明细，需要 LARK_REVIEWS_TABLE_ID）： npm run views:stores
//   Monthly_Metrics（每月评论增长，需要 LARK_METRICS_TABLE_ID）：npm run views:metrics
//   Review_Daily（每日评论数，需要 LARK_DAILY_TABLE_ID）：npm run views:daily
//   Store_Scorecard（评分卡，需要 LARK_SCORECARD_TABLE_ID）：npm run views:scorecard
//   预览（不联网）：在命令后加 :dry，例如 npm run views:metrics:dry
import { readFileSync } from "node:fs";
import { createViews, planViews } from "../src/lib/store-views.js";

const args = process.argv.slice(2);
const DRY_RUN = args.includes("--dry-run");
const TABLE_ENV = args.includes("--table") ? args[args.indexOf("--table") + 1] : "LARK_REVIEWS_TABLE_ID";
const stores = JSON.parse(readFileSync(new URL("../data/stores.json", import.meta.url), "utf8"));

function requireEnv(name) {
  const value = process.env[name];
  if (!value || value.includes("xxxx")) throw new Error(`请在 .env 里填写 ${name}`);
  return value;
}

async function lark(url, token, method = "GET", body) {
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.code !== 0) throw new Error(`Lark ${json.code ?? res.status}: ${json.msg ?? res.statusText}`);
  return json.data ?? {};
}

async function tenantToken(apiBase) {
  const res = await fetch(`${apiBase}/open-apis/auth/v3/tenant_access_token/internal`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ app_id: requireEnv("LARK_APP_ID"), app_secret: requireEnv("LARK_APP_SECRET") }),
  });
  const json = await res.json();
  if (json.code !== 0) throw new Error(`Lark ${json.code}: ${json.msg}`);
  return json.tenant_access_token;
}

async function main() {
  if (DRY_RUN) {
    console.log("预览模式：不会联网。将为每家店建一个视图：\n");
    for (const step of planViews(stores, [])) console.log(`- ${step.name}`);
    return;
  }
  const apiBase = process.env.LARK_API_BASE || "https://open.larksuite.com";
  const tableUrl = `${apiBase}/open-apis/bitable/v1/apps/${requireEnv("LARK_APP_TOKEN")}/tables/${requireEnv(TABLE_ENV)}`;
  const token = await tenantToken(apiBase);

  const fields = (await lark(`${tableUrl}/fields?page_size=100`, token)).items;
  const storeIdField = fields.find((f) => f.field_name === "store_id");
  if (!storeIdField) throw new Error(`${TABLE_ENV} 对应的表里找不到 store_id 字段`);

  const client = {
    async listViews() {
      return (await lark(`${tableUrl}/views?page_size=100`, token)).items ?? [];
    },
    async createView(name) {
      const data = await lark(`${tableUrl}/views`, token, "POST", { view_name: name, view_type: "grid" });
      console.log(`  已创建视图 ${name}`);
      return data.view;
    },
    async setFilter(viewId, property) {
      await lark(`${tableUrl}/views/${viewId}`, token, "PATCH", { property });
    },
  };
  const result = await createViews(stores, storeIdField.field_id, client);
  console.log(`\n完成：新建 ${result.created} 个视图，已存在跳过 ${result.skipped} 个。`);
  if (result.filterFailed.length > 0) {
    console.log("\n以下视图已创建，但自动设置筛选失败，请在 Lark 里手动加筛选条件「store_id 是 <编号>」：");
    for (const f of result.filterFailed) console.log(`  - ${f.name}：${f.error}`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`\n失败：${err.message}`);
  process.exitCode = 1;
});
