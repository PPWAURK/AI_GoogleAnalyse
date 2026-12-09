// 把 data/stores.json 里的 13 家门店写入 Lark 的 Stores 表。
//   预览（不联网）：npm run import:stores:dry
//   正式写入（读取 .env，需要 LARK_STORES_TABLE_ID）：npm run import:stores
import { readFileSync } from "node:fs";
import { buildStoreRows, adaptRowsToFields, importStores } from "../src/lib/stores-import.js";
import { createLarkClient } from "../src/nodes/lark-upsert.js";

const DRY_RUN = process.argv.includes("--dry-run");
const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));

function requireEnv(name) {
  const value = process.env[name];
  if (!value || value.includes("xxxx")) throw new Error(`请在 .env 里填写 ${name}`);
  return value;
}

async function http({ method, url, headers, body }) {
  const res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return res.json();
}

async function listFields(apiBase, appToken, tableId, token) {
  const res = await http({
    method: "GET",
    url: `${apiBase}/open-apis/bitable/v1/apps/${appToken}/tables/${tableId}/fields?page_size=100`,
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.code !== 0) throw new Error(`Lark ${res.code}: ${res.msg}`);
  return res.data.items;
}

async function tenantToken(apiBase) {
  const res = await http({
    method: "POST",
    url: `${apiBase}/open-apis/auth/v3/tenant_access_token/internal`,
    headers: { "Content-Type": "application/json" },
    body: { app_id: requireEnv("LARK_APP_ID"), app_secret: requireEnv("LARK_APP_SECRET") },
  });
  if (res.code !== 0) throw new Error(`Lark ${res.code}: ${res.msg}`);
  return res.tenant_access_token;
}

async function main() {
  const rows = buildStoreRows(read("../data/stores.json"), read("../lark/store-targets.json"));
  if (DRY_RUN) {
    console.log("预览模式：不会联网。将写入以下门店：\n");
    for (const r of rows) console.log(`${r.store_id}  目标 ${String(r.monthly_review_target).padStart(2)}  ${r.store_name}  ${r.gbp_location_id}`);
    return;
  }
  const apiBase = process.env.LARK_API_BASE || "https://open.larksuite.com";
  const appToken = requireEnv("LARK_APP_TOKEN");
  const tableId = requireEnv("LARK_STORES_TABLE_ID");
  const token = await tenantToken(apiBase);
  const fitted = adaptRowsToFields(rows, await listFields(apiBase, appToken, tableId, token));
  const client = createLarkClient({ apiBase, appToken, token, http });
  const result = await importStores(client, tableId, fitted);
  console.log(`完成：新增 ${result.created} 行，更新 ${result.updated} 行。`);
}

main().catch((err) => {
  console.error(`\n失败：${err.message}`);
  process.exitCode = 1;
});
