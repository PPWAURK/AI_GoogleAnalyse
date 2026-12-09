// 给 Review_Records 建 6 个原因数字列（SERVICE…INDISPONIBLE，命中为 1），并按已有的 classification 补值。可重复运行。
//   npm run backfill:reason-fields
import { CATEGORIES, reasonFields } from "../src/nodes/ai-classify.js";
import { createLarkClient } from "../src/nodes/lark-upsert.js";

const WRITE_BATCH = 100;
const NUMBER_FIELD_TYPE = 2;
const INTEGER_FORMAT = "0";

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
  const tableId = requireEnv("LARK_REVIEWS_TABLE_ID");
  const auth = await http({ method: "POST", url: `${apiBase}/open-apis/auth/v3/tenant_access_token/internal`, headers: { "Content-Type": "application/json" }, body: { app_id: requireEnv("LARK_APP_ID"), app_secret: requireEnv("LARK_APP_SECRET") } });
  if (auth.code !== 0) throw new Error(`Lark ${auth.code}: ${auth.msg}`);
  const headers = { Authorization: `Bearer ${auth.tenant_access_token}`, "Content-Type": "application/json" };
  const fieldsUrl = `${apiBase}/open-apis/bitable/v1/apps/${appToken}/tables/${tableId}/fields`;

  const existing = new Set((await http({ method: "GET", url: `${fieldsUrl}?page_size=100`, headers })).data.items.map((f) => f.field_name));
  for (const name of CATEGORIES.filter((c) => !existing.has(c))) {
    const res = await http({ method: "POST", url: fieldsUrl, headers, body: { field_name: name, type: NUMBER_FIELD_TYPE, property: { formatter: INTEGER_FORMAT } } });
    if (res.code !== 0) throw new Error(`建字段 ${name} 失败 ${res.code}: ${res.msg}`);
    console.log(`已新建数字字段 ${name}。`);
  }

  const lark = createLarkClient({ apiBase, appToken, token: auth.tenant_access_token, http });
  const classified = (await lark.search(tableId, [])).filter((r) => r.review_key && r.classification?.length);
  const updates = classified.map((r) => ({ record_id: r.record_id, fields: reasonFields(r.classification) }));
  let written = 0;
  for (let i = 0; i < updates.length; i += WRITE_BATCH) written += await lark.batchUpdate(tableId, updates.slice(i, i + WRITE_BATCH));
  console.log(`已分类的差评 ${classified.length} 条，补写原因数字列 ${written} 条。`);
}

main().catch((err) => {
  console.error(`\n失败：${err.message}`);
  process.exitCode = 1;
});
