// 用 Stores + Review_Daily 重算 Store_Scorecard 某个统计周期（25 日到下月 25 日）。可重复运行。
//   npm run backfill:scorecard                      刚结束的周期
//   npm run backfill:scorecard -- --month 2026-09   指定周期（以起始月命名）；可写多个：--month 2026-09 --month 2026-10
import { run } from "../src/nodes/compute-scorecard.js";
import { CYCLE_CUTOFF_DAY, cycleRange, lastCompletedCycle } from "../src/lib/time.js";
import { cleanFields, createLarkClient } from "../src/nodes/lark-upsert.js";

const args = process.argv.slice(2);
const MONTHS = args.flatMap((a, i) => (a === "--month" ? [args[i + 1]] : []));

function requireEnv(name) {
  const value = process.env[name];
  if (!value || value.includes("xxxx")) throw new Error(`请在 .env 里填写 ${name}`);
  return value;
}

async function http({ method, url, headers, body }) {
  const res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return res.json();
}

/** compute-scorecard 的 run() 读 Lark search 分页格式，这里把已读出的行包回去。 */
const asPages = (rows) => [{ json: { code: 0, data: { items: rows.map(({ record_id, ...fields }) => ({ record_id, fields })) } } }];

async function main() {
  const apiBase = process.env.LARK_API_BASE || "https://open.larksuite.com";
  const auth = await http({ method: "POST", url: `${apiBase}/open-apis/auth/v3/tenant_access_token/internal`, headers: { "Content-Type": "application/json" }, body: { app_id: requireEnv("LARK_APP_ID"), app_secret: requireEnv("LARK_APP_SECRET") } });
  if (auth.code !== 0) throw new Error(`Lark ${auth.code}: ${auth.msg}`);
  const lark = createLarkClient({ apiBase, appToken: requireEnv("LARK_APP_TOKEN"), token: auth.tenant_access_token, http });
  const scorecardId = requireEnv("LARK_SCORECARD_TABLE_ID");
  const fieldsUrl = `${apiBase}/open-apis/bitable/v1/apps/${requireEnv("LARK_APP_TOKEN")}/tables/${scorecardId}/fields`;
  const headers = { Authorization: `Bearer ${auth.tenant_access_token}`, "Content-Type": "application/json" };
  const have = (await http({ method: "GET", url: `${fieldsUrl}?page_size=100`, headers })).data.items.map((f) => f.field_name);
  if (!have.includes("cycle_label")) {
    const res = await http({ method: "POST", url: fieldsUrl, headers, body: { field_name: "cycle_label", type: 1 } });
    if (res.code !== 0) throw new Error(`建字段失败 ${res.code}: ${res.msg}`);
    console.log("已新建文本字段 cycle_label。");
  }
  const [stores, daily, existing, reviews] = await Promise.all([requireEnv("LARK_STORES_TABLE_ID"), requireEnv("LARK_DAILY_TABLE_ID"), scorecardId, requireEnv("LARK_REVIEWS_TABLE_ID")].map((t) => lark.search(t, [])));
  const byKey = new Map(existing.filter((r) => r.score_key).map((r) => [r.score_key, r]));
  const months = MONTHS.length > 0 ? MONTHS : [lastCompletedCycle(Date.now(), CYCLE_CUTOFF_DAY)];

  for (const month of months) {
    const { startMs, endMs } = cycleRange(month, CYCLE_CUTOFF_DAY);
    const inCycle = reviews.filter((r) => Number(r.created_at) >= startMs && Number(r.created_at) < endMs); // 含审核员手改过门店的评论
    const { rows } = run(asPages(stores), asPages(daily), month, CYCLE_CUTOFF_DAY, Date.now(), inCycle);
    // 更新时保留 null：完成率分段列要把上次的旧值清掉
    const updates = rows.filter((r) => byKey.has(r.score_key)).map((r) => ({ record_id: byKey.get(r.score_key).record_id, fields: r }));
    const creates = rows.filter((r) => !byKey.has(r.score_key)).map((r) => ({ fields: cleanFields(r) }));
    if (updates.length > 0) await lark.batchUpdate(scorecardId, updates);
    if (creates.length > 0) await lark.batchCreate(scorecardId, creates);
    console.log(`${month}：更新 ${updates.length} 行，新增 ${creates.length} 行。`);
  }
}

main().catch((err) => {
  console.error(`\n失败：${err.message}`);
  process.exitCode = 1;
});
