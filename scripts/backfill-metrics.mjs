// 用 Snapshots + Review_Daily 一次性补算历史月份的 Monthly_Metrics（每店每月评论增长）。
//   预览（读 Lark，不写入）：npm run backfill:metrics:dry
//   正式写入：              npm run backfill:metrics
//   指定范围：npm run backfill:metrics -- --from 2026-01 --to 2026-10
// 需要 .env：LARK_APP_ID / LARK_APP_SECRET / LARK_APP_TOKEN / LARK_STORES_TABLE_ID /
//           LARK_SNAPSHOTS_TABLE_ID / LARK_DAILY_TABLE_ID / LARK_METRICS_TABLE_ID
import { computeMonthRows, monthsBetween } from "../src/nodes/compute-monthly-metrics.js";
import { cleanFields, createLarkClient } from "../src/nodes/lark-upsert.js";
import { CYCLE_CUTOFF_DAY, cycleRange, lastCompletedCycle } from "../src/lib/time.js";

const args = process.argv.slice(2);
const DRY_RUN = args.includes("--dry-run");
const argValue = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
const FIRST_MONTH = argValue("--from") ?? "2026-01";
const LAST_MONTH = argValue("--to") ?? lastCompletedCycle(Date.now(), CYCLE_CUTOFF_DAY);
const CUTOFF_DAY = CYCLE_CUTOFF_DAY; // 与工作流 C 一致：每月 25 日到下月 25 日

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

async function main() {
  const apiBase = process.env.LARK_API_BASE || "https://open.larksuite.com";
  const client = createLarkClient({ apiBase, appToken: requireEnv("LARK_APP_TOKEN"), token: await tenantToken(apiBase), http });
  const [storeRows, snapshotRows, dailyRows, reviewRows] = await Promise.all([
    client.search(requireEnv("LARK_STORES_TABLE_ID"), []),
    client.search(requireEnv("LARK_SNAPSHOTS_TABLE_ID"), []),
    client.search(requireEnv("LARK_DAILY_TABLE_ID"), []),
    client.search(requireEnv("LARK_REVIEWS_TABLE_ID"), [], ["review_key", "store_id", "rating", "created_at"]),
  ]);
  const stores = storeRows.filter((s) => s.store_id && s.is_active === true);
  const snapshots = snapshotRows.map((s) => ({ ...s, observed_date: Number(s.observed_date) }));
  console.log(`读取到 ${stores.length} 家店、${snapshots.length} 条快照、${dailyRows.length} 条每日计数。`);

  const months = monthsBetween(FIRST_MONTH, LAST_MONTH);
  const now = Date.now();
  const rows = months.flatMap((month) => {
    const { startMs, endMs } = cycleRange(month, CUTOFF_DAY);
    const inCycle = reviewRows.filter((r) => Number(r.created_at) >= startMs && Number(r.created_at) < endMs); // 含审核员手改过门店的评论
    return computeMonthRows(stores, snapshots, dailyRows, month, now, CUTOFF_DAY, inCycle);
  });
  const withGrowth = rows.filter((r) => r.net_growth !== null).length;
  console.log(`${FIRST_MONTH} ~ ${LAST_MONTH}：共 ${rows.length} 行，其中 ${withGrowth} 行有净增长，${rows.length - withGrowth} 行缺快照。`);
  if (DRY_RUN) return;

  const table = requireEnv("LARK_METRICS_TABLE_ID");
  const existing = new Map((await client.search(table, [], ["month_key"])).map((r) => [r.month_key, r.record_id]));
  const toCreate = rows.filter((r) => !existing.has(r.month_key)).map((r) => ({ fields: cleanFields(r) }));
  const toUpdate = rows.filter((r) => existing.has(r.month_key)).map((r) => ({ record_id: existing.get(r.month_key), fields: cleanFields(r) }));
  const created = toCreate.length ? await client.batchCreate(table, toCreate) : 0;
  const updated = toUpdate.length ? await client.batchUpdate(table, toUpdate) : 0;
  console.log(`\n完成：新增 ${created} 行，更新 ${updated} 行。`);
}

main().catch((err) => {
  console.error(`\n失败：${err.message}`);
  process.exitCode = 1;
});
