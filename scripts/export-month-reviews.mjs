import { readFile, mkdir, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { collectMonth } from "../src/gbp/monthly-reviews.js";
import { parisMonthRange } from "../src/lib/time.js";

const [month, storesFile = "data/stores.json"] = process.argv.slice(2);
try {
  const { startMs, endMs } = parisMonthRange(month);
  const stores = JSON.parse(await readFile(resolve(storesFile), "utf8"));
  if (!Array.isArray(stores) || stores.length !== 13 ||
      stores.some((s) => !/^ZHAO-\d{3}$/.test(s.store_id)) ||
      new Set(stores.map((s) => s.store_id)).size !== 13 ||
      stores.some((s) => s.is_active === false)) {
    throw new Error("本次要求完整覆盖 13 家门店，清单须包含 13 个唯一且启用的门店编号");
  }
  const locations = stores.map((s) => s.gbp_location_id);
  if (locations.filter(Boolean).length !== new Set(locations.filter(Boolean)).size) {
    throw new Error("不同门店不能使用相同的官方 gbp_location_id");
  }
  const accessToken = process.env.GBP_ACCESS_TOKEN;
  const results = [];
  const reviews = [];
  for (const store of stores) {
    try {
      const { reviews: rows, ...coverage } = await collectMonth(store, month, accessToken);
      reviews.push(...rows);
      results.push(coverage);
    } catch (e) {
      results.push({ store_id: store.store_id, status: "INCOMPLETE", error: e.message });
    }
  }
  const complete = results.every((r) => r.status === "API_CURRENT_REVIEWS_VERIFIED");
  const report = {
    month, timezone: "Europe/Paris", fetched_at: new Date().toISOString(),
    start_inclusive_utc: new Date(startMs).toISOString(),
    end_exclusive_utc: new Date(endMs).toISOString(),
    status: complete ? "API_CURRENT_REVIEWS_VERIFIED" : "INCOMPLETE",
    scope: "本次官方接口仍可返回、且 createTime 属于目标月的评论；不是历史删除评论或原文版本的恢复证明。",
    stores: results,
    review_count: complete ? reviews.length : null,
  };
  // 每次独立目录，失败运行不会覆盖或冒充上一次成功的导出。
  const dir = resolve("data/monthly", month, report.fetched_at.replace(/[:.]/g, "-"));
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeFile(join(dir, "coverage.json"), JSON.stringify(report, null, 2) + "\n", { mode: 0o600 });
  if (complete) {
    await writeFile(join(dir, "reviews.json"), JSON.stringify(reviews, null, 2) + "\n", { mode: 0o600 });
  }
  console.log(`${report.status}：${results.filter((r) => r.status === "API_CURRENT_REVIEWS_VERIFIED").length}/13 家通过，报告：${join(dir, "coverage.json")}`);
  if (!complete) process.exitCode = 1;
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
