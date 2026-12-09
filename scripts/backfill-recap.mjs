// 给 AI_Reports 建 recap 字段，并用已有报告 + 评分卡补全看板短摘要（不调用模型）。可重复运行。
//   npm run backfill:recap
import { buildRecap } from "../src/nodes/ai-report.js";
import { createLarkClient } from "../src/nodes/lark-upsert.js";

const WRITE_BATCH = 100;
const TEXT_FIELD_TYPE = 1;
const lines = (text) => String(text ?? "").split("\n").map((l) => l.trim()).filter(Boolean);

function requireEnv(name) {
  const value = process.env[name];
  if (!value || value.includes("xxxx")) throw new Error(`请在 .env 里填写 ${name}`);
  return value;
}

async function http({ method, url, headers, body }) {
  const res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return res.json();
}

/** 把已写入 Lark 的文本还原成 buildRecap 需要的结构。 */
export function reportFromRow(row) {
  return {
    negative_topics: lines(row.negative_topics).map((l) => ({ topic: l.replace(/（\d+ 条）$/, "") })),
    recommendations: lines(row.recommendations).map((l) => {
      const m = l.match(/^\[(.+?)\]\s*(.*)$/);
      return { owner: m ? m[1] : "店长", action: m ? m[2] : l };
    }),
  };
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
  if (!existing.data.items.some((f) => f.field_name === "recap")) {
    const res = await http({ method: "POST", url: fieldsUrl, headers, body: { field_name: "recap", type: TEXT_FIELD_TYPE } });
    if (res.code !== 0) throw new Error(`建字段失败 ${res.code}: ${res.msg}`);
    console.log("已新建文本字段 recap。");
  }

  const lark = createLarkClient({ apiBase, appToken, token: auth.tenant_access_token, http });
  const scores = new Map((await lark.search(requireEnv("LARK_SCORECARD_TABLE_ID"), [])).filter((r) => r.score_key).map((r) => [r.score_key, r]));
  const reports = (await lark.search(reportsId, [])).filter((r) => r.report_key);
  const updates = reports
    .map((r) => ({ record_id: r.record_id, recap: buildRecap(scores.get(r.report_key) ?? null, reportFromRow(r)), old: r.recap }))
    .filter((u) => u.recap !== u.old)
    .map((u) => ({ record_id: u.record_id, fields: { recap: u.recap } }));
  let written = 0;
  for (let i = 0; i < updates.length; i += WRITE_BATCH) written += await lark.batchUpdate(reportsId, updates.slice(i, i + WRITE_BATCH));
  console.log(`报告 ${reports.length} 份，补全摘要 ${written} 份。`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(`\n失败：${err.message}`);
    process.exitCode = 1;
  });
}
