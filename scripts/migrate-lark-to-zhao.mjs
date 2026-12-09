// 一次性把 Lark Base「ZHAO | Google Reviews Intelligence」的评论数据搬进 ZHAO's family（MySQL）。
// 按业务键 upsert，可以重复运行；切换当天再跑一次即可补上增量。
//   npm run migrate:zhao              迁移并对账
//   npm run migrate:zhao -- --dry-run 只读 Lark、显示各表条数，不写入
// 需要 .env：LARK_APP_ID、LARK_APP_SECRET、LARK_APP_TOKEN、各 LARK_*_TABLE_ID，
//           ZHAO_API_URL（如 https://api.zhaosfamily.com/api）、REVIEWS_PIPELINE_TOKEN。
import { chunk } from "../src/lib/lark.js";
import { MIGRATION_TABLES, toZhaoRecords, uniqueKeyCount } from "../src/lib/zhao-migration.js";
import { createLarkClient, createZhaoClient } from "../src/nodes/lark-upsert.js";

const DRY_RUN = process.argv.includes("--dry-run");
const WRITE_BATCH = 200;

function requireEnv(name) {
  const value = process.env[name];
  if (!value || value.includes("xxxx")) throw new Error(`请在 .env 里填写 ${name}`);
  return value;
}

async function http({ method, url, headers, body }) {
  const res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${method} ${url} -> HTTP ${res.status}: ${text.slice(0, 200)}`);
  }
}

/** 后端出错时返回 Nest 的 { statusCode, message }，统一成 Lark 的 code/msg 让客户端报出来。 */
async function zhaoHttp(options) {
  const body = await http(options);
  return body.code === undefined ? { code: body.statusCode ?? -1, msg: JSON.stringify(body.message ?? body) } : body;
}

async function main() {
  const apiBase = process.env.LARK_API_BASE || "https://open.larksuite.com";
  const auth = await http({ method: "POST", url: `${apiBase}/open-apis/auth/v3/tenant_access_token/internal`, headers: { "Content-Type": "application/json" }, body: { app_id: requireEnv("LARK_APP_ID"), app_secret: requireEnv("LARK_APP_SECRET") } });
  if (auth.code !== 0) throw new Error(`Lark ${auth.code}: ${auth.msg}`);
  const lark = createLarkClient({ apiBase, appToken: requireEnv("LARK_APP_TOKEN"), token: auth.tenant_access_token, http });
  const zhao = DRY_RUN ? null : createZhaoClient({ apiBase: requireEnv("ZHAO_API_URL"), token: requireEnv("REVIEWS_PIPELINE_TOKEN"), http: zhaoHttp });

  const report = [];
  for (const spec of MIGRATION_TABLES) {
    const tableId = process.env[spec.env];
    if (!tableId) {
      if (spec.optional) {
        report.push({ table: spec.table, note: `跳过：未设置 ${spec.env}` });
        continue;
      }
      requireEnv(spec.env);
    }
    const rows = await lark.search(tableId, []);
    const { records, skipped } = toZhaoRecords(spec, rows);
    const expected = uniqueKeyCount(spec, records);
    let written = 0;
    if (zhao) {
      for (const part of chunk(records, WRITE_BATCH)) written += await zhao.batchCreate(spec.table, part);
    }
    const inZhao = zhao ? (await zhao.search(spec.table, [], [spec.key])).length : null;
    report.push({ table: spec.table, lark_rows: rows.length, skipped_no_key: skipped, unique_keys: expected, written, zhao_rows: inZhao, ok: zhao ? inZhao >= expected : null });
    console.log(`${spec.table}: Lark ${rows.length} 行 → 写入 ${written}，后端现有 ${inZhao ?? "-"}`);
  }
  console.table(report);
  if (report.some((r) => r.ok === false)) {
    process.exitCode = 1;
    console.error("有表的后端条数少于 Lark 唯一键数，请检查上面的报错。");
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
