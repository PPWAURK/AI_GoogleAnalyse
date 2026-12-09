// 给 Store_Scorecard 建「完成率」4 个字段，并按已有的 new_reviews / review_target 补全历史行。可重复运行。
//   npm run backfill:completion
import { completionFields } from "../src/nodes/compute-scorecard.js";
import { createLarkClient } from "../src/nodes/lark-upsert.js";

const WRITE_BATCH = 100;
const NUMBER_FIELD_TYPE = 2;
const PERCENT_FORMAT = "0.00%";
const FIELD_NAMES = ["completion_rate", "completion_met", "completion_mid", "completion_low"];

function requireEnv(name) {
  const value = process.env[name];
  if (!value || value.includes("xxxx")) throw new Error(`请在 .env 里填写 ${name}`);
  return value;
}

async function http({ method, url, headers, body }) {
  const res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return res.json();
}

async function main() {
  const apiBase = process.env.LARK_API_BASE || "https://open.larksuite.com";
  const appToken = requireEnv("LARK_APP_TOKEN");
  const tableId = requireEnv("LARK_SCORECARD_TABLE_ID");
  const auth = await http({ method: "POST", url: `${apiBase}/open-apis/auth/v3/tenant_access_token/internal`, headers: { "Content-Type": "application/json" }, body: { app_id: requireEnv("LARK_APP_ID"), app_secret: requireEnv("LARK_APP_SECRET") } });
  if (auth.code !== 0) throw new Error(`Lark ${auth.code}: ${auth.msg}`);
  const headers = { Authorization: `Bearer ${auth.tenant_access_token}`, "Content-Type": "application/json" };
  const fieldsUrl = `${apiBase}/open-apis/bitable/v1/apps/${appToken}/tables/${tableId}/fields`;

  const existing = await http({ method: "GET", url: `${fieldsUrl}?page_size=100`, headers });
  const have = new Set(existing.data.items.map((f) => f.field_name));
  for (const name of FIELD_NAMES.filter((n) => !have.has(n))) {
    const res = await http({ method: "POST", url: fieldsUrl, headers, body: { field_name: name, type: NUMBER_FIELD_TYPE, property: { formatter: PERCENT_FORMAT } } });
    if (res.code !== 0) throw new Error(`建字段 ${name} 失败 ${res.code}: ${res.msg}`);
    console.log(`已新建数字字段 ${name}（百分比）。`);
  }

  const lark = createLarkClient({ apiBase, appToken, token: auth.tenant_access_token, http });
  const rows = (await lark.search(tableId, [])).filter((r) => r.score_key);
  const updates = rows.map((r) => {
    const target = r.review_target === undefined || r.review_target === null ? null : Number(r.review_target);
    return { record_id: r.record_id, fields: completionFields(Number(r.new_reviews ?? 0), target) };
  });
  let written = 0;
  for (let i = 0; i < updates.length; i += WRITE_BATCH) written += await lark.batchUpdate(tableId, updates.slice(i, i + WRITE_BATCH));
  console.log(`评分卡 ${rows.length} 行，已补全完成率 ${written} 行。`);
}

main().catch((err) => {
  console.error(`\n失败：${err.message}`);
  process.exitCode = 1;
});
