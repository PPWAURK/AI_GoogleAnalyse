// 单店月度 AI 分析：先给当月还没分类的差评分类，再生成并写入 AI_Reports。n8n 工作流 D 和脚本共用。
import { classifyReviewList } from "./classify-store.js";
import { syncFeedback } from "./feedback.js";
import { generateReport } from "./ai-report.js";
import { larkTextFilter } from "../lib/lark.js";
import { cycleLabel, cycleMonthOf, previousMonth } from "../lib/time.js";

const keyed = (rows, field) => new Map(rows.filter((r) => r[field]).map((r) => [r[field], r]));

/**
 * lark: createLarkClient 的返回值；tables: { reviews, metrics, scorecard, reports } 表 ID；
 * callModel({system, user}) → 文本。任何失败都只记在返回值里，不抛出，方便循环继续下一家店。
 */
export async function analyseStore({ store, month, cutoffDay = 0, lark, tables, callModel }) {
  const out = { store_id: store.store_id, month, classified: 0, classify_failed: 0, report: "failed", confidence: null };
  try {
    const filter = [larkTextFilter("store_id", store.store_id)];
    const feedback = await syncFeedback({ lark, table: tables.reviews, storeId: store.store_id });
    const all = (await lark.search(tables.reviews, filter)).filter((r) => r.store_id === store.store_id && r.created_at && cycleMonthOf(Number(r.created_at), cutoffDay) === month);
    const sorted = all.sort((a, b) => Number(a.created_at) - Number(b.created_at));
    const classified = await classifyReviewList(sorted, lark, tables.reviews, callModel, feedback.examples);
    out.classified = classified.classified;
    out.classify_failed = classified.failed.length;

    const [metrics, scores, reports] = await Promise.all([
      lark.search(tables.metrics, filter),
      lark.search(tables.scorecard, filter),
      lark.search(tables.reports, [larkTextFilter("report_key", `${store.store_id}:${month}`)]),
    ]);
    const metricsByKey = keyed(metrics, "month_key");
    const data = {
      metrics: metricsByKey.get(`${store.store_id}:${month}`) ?? null,
      prev: metricsByKey.get(`${store.store_id}:${previousMonth(month)}`) ?? null,
      score: keyed(scores, "score_key").get(`${store.store_id}:${month}`) ?? null,
      reviews: classified.reviews,
    };
    const existing = reports.find((r) => r.report_key === `${store.store_id}:${month}`);
    if (existing?.status === "APPROVED") return { ...out, report: "skipped" };

    const row = { ...(await generateReport(store, month, data, callModel)), cycle_label: cycleLabel(month, cutoffDay) };
    const fields = Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null && v !== undefined && v !== ""));
    if (existing) {
      await lark.batchUpdate(tables.reports, [{ record_id: existing.record_id, fields }]);
      return { ...out, report: "updated", confidence: row.confidence };
    }
    await lark.batchCreate(tables.reports, [{ fields }]);
    return { ...out, report: "created", confidence: row.confidence };
  } catch (err) {
    return { ...out, error: err.message };
  }
}
