// 给 Review_Records 和 AI_Reports 建 cycle_label（统计周期）字段并补全历史行，供仪表盘切片器下拉选择。可重复运行。
//   npm run backfill:cycle-labels
import { CYCLE_CUTOFF_DAY, cycleLabel, cycleMonthOf } from "../src/lib/time.js";
import { createLarkClient } from "../src/nodes/lark-upsert.js";

const WRITE_BATCH = 100;
const TEXT_FIELD_TYPE = 1;
const label = (month) => cycleLabel(month, CYCLE_CUTOFF_DAY);
const TABLES = [
  { name: "Review_Records", env: "LARK_REVIEWS_TABLE_ID", key: "review_key", labelOf: (r) => (r.created_at ? label(cycleMonthOf(Number(r.created_at), CYCLE_CUTOFF_DAY)) : null) },
  { name: "AI_Reports", env: "LARK_AI_REPORTS_TABLE_ID", key: "report_key", labelOf: (r) => (r.month ? label(r.month) : null) },
];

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
  const auth = await http({ method: "POST", url: `${apiBase}/open-apis/auth/v3/tenant_access_token/internal`, headers: { "Content-Type": "application/json" }, body: { app_id: requireEnv("LARK_APP_ID"), app_secret: requireEnv("LARK_APP_SECRET") } });
  if (auth.code !== 0) throw new Error(`Lark ${auth.code}: ${auth.msg}`);
  const headers = { Authorization: `Bearer ${auth.tenant_access_token}`, "Content-Type": "application/json" };
  const lark = createLarkClient({ apiBase, appToken, token: auth.tenant_access_token, http });

  for (const table of TABLES) {
    const tableId = requireEnv(table.env);
    const fieldsUrl = `${apiBase}/open-apis/bitable/v1/apps/${appToken}/tables/${tableId}/fields`;
    const have = (await http({ method: "GET", url: `${fieldsUrl}?page_size=100`, headers })).data.items.map((f) => f.field_name);
    if (!have.includes("cycle_label")) {
      const res = await http({ method: "POST", url: fieldsUrl, headers, body: { field_name: "cycle_label", type: TEXT_FIELD_TYPE } });
      if (res.code !== 0) throw new Error(`${table.name} 建字段失败 ${res.code}: ${res.msg}`);
      console.log(`已在 ${table.name} 新建文本字段 cycle_label。`);
    }
    const rows = (await lark.search(tableId, [])).filter((r) => r[table.key]);
    const updates = rows
      .map((r) => ({ record_id: r.record_id, next: table.labelOf(r), old: r.cycle_label }))
      .filter((u) => u.next && u.next !== u.old)
      .map((u) => ({ record_id: u.record_id, fields: { cycle_label: u.next } }));
    let written = 0;
    for (let i = 0; i < updates.length; i += WRITE_BATCH) written += await lark.batchUpdate(tableId, updates.slice(i, i + WRITE_BATCH));
    console.log(`${table.name}：共 ${rows.length} 行，补全周期 ${written} 行。`);
  }
}

main().catch((err) => {
  console.error(`\n失败：${err.message}`);
  process.exitCode = 1;
});
