// 给 Review_Records 和 AI_Reports 建 store_name 字段，并给已有差评补上短店名（仪表盘横轴用）。可重复运行。
//   npm run backfill:store-names
import { shortStoreName } from "../src/lib/store-name.js";
import { createLarkClient } from "../src/nodes/lark-upsert.js";

const WRITE_BATCH = 100;
const TABLES = [
  { label: "Review_Records", envName: "LARK_REVIEWS_TABLE_ID", keyField: "review_key" },
  { label: "AI_Reports", envName: "LARK_AI_REPORTS_TABLE_ID", keyField: "report_key" },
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
  const token = auth.tenant_access_token;
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const base = `${apiBase}/open-apis/bitable/v1/apps/${appToken}/tables`;

  const lark = createLarkClient({ apiBase, appToken, token, http });
  const stores = await lark.search(requireEnv("LARK_STORES_TABLE_ID"), []);
  const names = new Map(stores.filter((s) => s.store_id).map((s) => [s.store_id, shortStoreName(s)]));

  for (const { label, envName, keyField } of TABLES) {
    const tableId = requireEnv(envName);
    const fields = await http({ method: "GET", url: `${base}/${tableId}/fields?page_size=100`, headers });
    if (!fields.data.items.some((f) => f.field_name === "store_name")) {
      const created = await http({ method: "POST", url: `${base}/${tableId}/fields`, headers, body: { field_name: "store_name", type: 1 } });
      if (created.code !== 0) throw new Error(`建字段失败 ${created.code}: ${created.msg}`);
      console.log(`已在 ${label} 新建文本字段 store_name。`);
    }
    const rows = (await lark.search(tableId, [])).filter((r) => r[keyField]);
    const updates = rows
      .filter((r) => names.has(r.store_id) && r.store_name !== names.get(r.store_id))
      .map((r) => ({ record_id: r.record_id, fields: { store_name: names.get(r.store_id) } }));
    let written = 0;
    for (let i = 0; i < updates.length; i += WRITE_BATCH) written += await lark.batchUpdate(tableId, updates.slice(i, i + WRITE_BATCH));
    console.log(`${label}：共 ${rows.length} 行，补全店名 ${written} 行，已经正确 ${rows.length - updates.length} 行。`);
  }
}

main().catch((err) => {
  console.error(`\n失败：${err.message}`);
  process.exitCode = 1;
});
