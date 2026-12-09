// 把 P1 表（每月 25 日手工记录的评论总数和星级）导入 Lark 的 Snapshots 表，来源标记为 MANUAL。
//   预览（不联网）：npm run import:p1:dry -- "<CSV 路径>"
//   正式写入（读取 .env，需要 LARK_SNAPSHOTS_TABLE_ID）：npm run import:p1 -- "<CSV 路径>"
import { readFileSync } from "node:fs";
import { buildSnapshotRows, importSnapshots, parseP1Sheet } from "../src/lib/p1-import.js";
import { createLarkClient } from "../src/nodes/lark-upsert.js";

const YEAR = 2026;
const args = process.argv.slice(2);
const DRY_RUN = args.includes("--dry-run");
const csvPath = args.find((a) => !a.startsWith("--"));

function requireEnv(name) {
  const value = process.env[name];
  if (!value || value.includes("xxxx")) throw new Error(`请在 .env 里填写 ${name}`);
  return value;
}

async function http({ method, url, headers, body }) {
  const res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return res.json();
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

function printPreview(rows, warnings) {
  const stores = [...new Set(rows.map((r) => r.store_id))];
  console.log(`将写入 ${rows.length} 条历史快照，涉及 ${stores.length} 家店。\n`);
  for (const id of stores) {
    const mine = rows.filter((r) => r.store_id === id);
    const flagged = mine.filter((r) => r.capture_status === "NEED_REVIEW").length;
    console.log(`${id}  ${mine.length} 个月  最新 ${mine.at(-1).review_total}${flagged ? `  ⚠ ${flagged} 个月待核对` : ""}`);
  }
  if (warnings.length > 0) {
    console.log(`\n以下 ${warnings.length} 处「增长」与「总数变化」对不上，对应快照会标为 NEED_REVIEW：`);
    for (const w of warnings) console.log(`  - ${w}`);
  }
}

async function main() {
  if (!csvPath) throw new Error('请给出 CSV 路径，例如：npm run import:p1:dry -- "/Users/你/Downloads/xxx.csv"');
  const { rows, warnings } = buildSnapshotRows(parseP1Sheet(readFileSync(csvPath, "utf8")), YEAR);
  printPreview(rows, warnings);
  if (DRY_RUN) return;
  const apiBase = process.env.LARK_API_BASE || "https://open.larksuite.com";
  const client = createLarkClient({ apiBase, appToken: requireEnv("LARK_APP_TOKEN"), token: await tenantToken(apiBase), http });
  const result = await importSnapshots(client, requireEnv("LARK_SNAPSHOTS_TABLE_ID"), rows);
  console.log(`\n完成：新增 ${result.created} 行，更新 ${result.updated} 行。`);
}

main().catch((err) => {
  console.error(`\n失败：${err.message}`);
  process.exitCode = 1;
});
