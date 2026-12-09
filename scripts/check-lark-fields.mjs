// 检查 Lark Base 里每张表的字段类型是否与 lark/base-schema.json 一致。只读，不修改任何内容。
//   npm run check:lark
import { readFileSync } from "node:fs";
import { compareFieldTypes, fieldTypeName } from "../src/lib/lark-schema.js";

const schema = JSON.parse(readFileSync(new URL("../lark/base-schema.json", import.meta.url), "utf8"));

function requireEnv(name) {
  const value = process.env[name];
  if (!value || value.includes("xxxx")) throw new Error(`请在 .env 里填写 ${name}`);
  return value;
}

async function get(url, token) {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const body = await res.json();
  if (body.code !== 0) throw new Error(`Lark ${body.code}: ${body.msg}`);
  return body.data;
}

async function main() {
  const apiBase = process.env.LARK_API_BASE || "https://open.larksuite.com";
  const appToken = requireEnv("LARK_APP_TOKEN");
  const auth = await fetch(`${apiBase}/open-apis/auth/v3/tenant_access_token/internal`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ app_id: requireEnv("LARK_APP_ID"), app_secret: requireEnv("LARK_APP_SECRET") }),
  }).then((r) => r.json());
  if (auth.code !== 0) throw new Error(`Lark ${auth.code}: ${auth.msg}`);
  const token = auth.tenant_access_token;

  const tables = (await get(`${apiBase}/open-apis/bitable/v1/apps/${appToken}/tables?page_size=100`, token)).items;
  let problems = 0;
  for (const [name, table] of Object.entries(schema.tables)) {
    const found = tables.find((t) => t.name === name);
    if (!found) { console.log(`✗ ${name}：Base 里没有这张表`); problems += 1; continue; }
    const fields = (await get(`${apiBase}/open-apis/bitable/v1/apps/${appToken}/tables/${found.table_id}/fields?page_size=100`, token)).items;
    const { mismatched, missing } = compareFieldTypes(table, fields);
    if (mismatched.length === 0 && missing.length === 0) { console.log(`✓ ${name}`); continue; }
    problems += mismatched.length + missing.length;
    console.log(`✗ ${name}`);
    for (const m of mismatched) console.log(`    ${m.name}：现在是「${fieldTypeName(m.actual)}」，应为「${fieldTypeName(m.expected)}」`);
    for (const m of missing) console.log(`    ${m}：字段不存在`);
  }
  console.log(problems === 0 ? "\n全部一致。" : `\n共发现 ${problems} 处不一致。`);
}

main().catch((err) => { console.error(`\n失败：${err.message}`); process.exitCode = 1; });
