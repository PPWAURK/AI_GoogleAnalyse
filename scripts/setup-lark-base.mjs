// 在一个已存在的空 Lark Base 里按 lark/base-schema.json 建表。
//   预览（不联网、不需要凭据）：npm run setup:lark:dry
//   正式执行（读取 .env）：      npm run setup:lark
import { readFileSync } from "node:fs";
import { setupBase, planSetup, tablePayload } from "../src/lib/lark-schema.js";

const schema = JSON.parse(readFileSync(new URL("../lark/base-schema.json", import.meta.url), "utf8"));
const DRY_RUN = process.argv.includes("--dry-run");
const REQUEST_GAP_MS = 400;

const CONFIG_KEYS = {
  Stores: "storesTableId",
  Review_Records: "reviewsTableId",
  Review_Daily: "dailyTableId",
  Snapshots: "snapshotsTableId",
  Monthly_Metrics: "metricsTableId",
  Store_Scorecard: "scorecardTableId",
};

function requireEnv(name) {
  const value = process.env[name];
  if (!value || value.includes("xxxx")) throw new Error(`请在 .env 里填写 ${name}`);
  return value;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function larkFetch(url, options) {
  const res = await fetch(url, options);
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.code !== 0) {
    throw new Error(`Lark ${body.code ?? res.status}: ${body.msg ?? res.statusText}`);
  }
  return body;
}

function createClient(apiBase, appToken, token) {
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const tablesUrl = `${apiBase}/open-apis/bitable/v1/apps/${appToken}/tables`;
  return {
    async listTables() {
      const items = [];
      let pageToken = "";
      do {
        const query = new URLSearchParams({ page_size: "100", ...(pageToken ? { page_token: pageToken } : {}) });
        const body = await larkFetch(`${tablesUrl}?${query}`, { headers });
        items.push(...(body.data.items ?? []));
        pageToken = body.data.has_more ? body.data.page_token : "";
      } while (pageToken);
      return items;
    },
    async createTable(payload) {
      await sleep(REQUEST_GAP_MS);
      const body = await larkFetch(tablesUrl, { method: "POST", headers, body: JSON.stringify(payload) });
      console.log(`  已创建 ${payload.table.name}（${payload.table.fields.length} 个字段）`);
      return body.data;
    },
  };
}

async function tenantToken(apiBase, appId, appSecret) {
  const body = await larkFetch(`${apiBase}/open-apis/auth/v3/tenant_access_token/internal`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
  });
  return body.tenant_access_token;
}

function printDryRun() {
  console.log("预览模式：不会联网，也不会创建任何内容。将创建以下数据表：\n");
  for (const step of planSetup(schema, [])) {
    const payload = tablePayload(step.name, schema.tables[step.name]);
    console.log(`- ${step.name}（${payload.table.fields.length} 个字段，主键 ${schema.tables[step.name].key}）`);
  }
  const formulas = Object.values(schema.tables).flatMap((t) => t.fields.filter((f) => f.type === "formula").map((f) => f.name));
  console.log(`\n公式字段 ${formulas.join("、")} 会先建成数字字段，请建好后在 Lark 里改成公式。`);
}

function printResult(appToken, ids) {
  console.log("\n建表完成。请把下面的值填进 n8n 工作流 A、C 的 Config 节点：\n");
  console.log(`  larkAppToken     ${appToken}`);
  for (const [table, key] of Object.entries(CONFIG_KEYS)) console.log(`  ${key.padEnd(16)} ${ids[table]}`);
  console.log("\n下一步：在 Store_Scorecard 把 case_score、total_score 改成公式字段，并在 Stores 填入门店。");
}

async function main() {
  if (DRY_RUN) return printDryRun();
  const apiBase = process.env.LARK_API_BASE || "https://open.larksuite.com";
  const appToken = requireEnv("LARK_APP_TOKEN");
  const token = await tenantToken(apiBase, requireEnv("LARK_APP_ID"), requireEnv("LARK_APP_SECRET"));
  console.log("开始建表……");
  const ids = await setupBase(schema, createClient(apiBase, appToken, token));
  printResult(appToken, ids);
}

main().catch((err) => {
  console.error(`\n失败：${err.message}`);
  process.exitCode = 1;
});
