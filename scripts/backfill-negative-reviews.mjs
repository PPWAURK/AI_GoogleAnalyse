// 给 AI_Reports 建 negative_reviews 字段，并按每份报告的门店和月份补全当月差评原文（不调用模型）。可重复运行。
//   npm run backfill:negative-reviews
import { buildNegativeReviews } from "../src/nodes/ai-report.js";
import { createLarkClient } from "../src/nodes/lark-upsert.js";
import { CYCLE_CUTOFF_DAY, cycleMonthOf } from "../src/lib/time.js";

const WRITE_BATCH = 100;
const TEXT_FIELD_TYPE = 1;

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
  const reportsId = requireEnv("LARK_AI_REPORTS_TABLE_ID");
  const auth = await http({ method: "POST", url: `${apiBase}/open-apis/auth/v3/tenant_access_token/internal`, headers: { "Content-Type": "application/json" }, body: { app_id: requireEnv("LARK_APP_ID"), app_secret: requireEnv("LARK_APP_SECRET") } });
  if (auth.code !== 0) throw new Error(`Lark ${auth.code}: ${auth.msg}`);
  const headers = { Authorization: `Bearer ${auth.tenant_access_token}`, "Content-Type": "application/json" };
  const fieldsUrl = `${apiBase}/open-apis/bitable/v1/apps/${appToken}/tables/${reportsId}/fields`;

  const existing = await http({ method: "GET", url: `${fieldsUrl}?page_size=100`, headers });
  if (!existing.data.items.some((f) => f.field_name === "negative_reviews")) {
    const res = await http({ method: "POST", url: fieldsUrl, headers, body: { field_name: "negative_reviews", type: TEXT_FIELD_TYPE } });
    if (res.code !== 0) throw new Error(`建字段失败 ${res.code}: ${res.msg}`);
    console.log("已新建文本字段 negative_reviews。");
  }

  const lark = createLarkClient({ apiBase, appToken, token: auth.tenant_access_token, http });
  const reviews = (await lark.search(requireEnv("LARK_REVIEWS_TABLE_ID"), [])).filter((r) => r.review_key && r.created_at);
  const reports = (await lark.search(reportsId, [])).filter((r) => r.report_key);
  const updates = reports
    .map((r) => {
      const mine = reviews
        .filter((v) => v.store_id === r.store_id && cycleMonthOf(Number(v.created_at), CYCLE_CUTOFF_DAY) === r.month)
        .sort((a, b) => Number(a.created_at) - Number(b.created_at));
      return { record_id: r.record_id, text: buildNegativeReviews(mine), old: r.negative_reviews ?? "" };
    })
    .filter((u) => u.text !== u.old)
    .map((u) => ({ record_id: u.record_id, fields: { negative_reviews: u.text } }));
  let written = 0;
  for (let i = 0; i < updates.length; i += WRITE_BATCH) written += await lark.batchUpdate(reportsId, updates.slice(i, i + WRITE_BATCH));
  console.log(`报告 ${reports.length} 份，补全差评原文 ${written} 份。`);
}

main().catch((err) => {
  console.error(`\n失败：${err.message}`);
  process.exitCode = 1;
});
