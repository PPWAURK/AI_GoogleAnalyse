import { collectLarkRecords } from "../lib/lark.js";
import { reassignmentAdjustments } from "../lib/reassign.js";
import { cycleRange, nextMonth, parisDateString, previousMonth } from "../lib/time.js";

const MONTH_END_TOLERANCE_MS = 3 * 86400000 + 2 * 3600000; // 3 天，加 2 小时容纳夏令时切换

/**
 * 快照归属区间。自然月为 [月初, 下月初)；
 * 按截止日统计时，快照时间戳是实际采集时刻（如 25 日 03:30），
 * 截止日当天的快照应算作该周期的期末，故区间为 [截止日次日 00:00, 下周期截止日次日 00:00)。
 */
function snapshotRange(month, cutoffDay) {
  return cycleRange(month, cutoffDay === 0 ? 0 : cutoffDay + 1);
}

function latestSnapshotInCycle(snapshots, month, cutoffDay) {
  const { startMs, endMs } = snapshotRange(month, cutoffDay);
  const inCycle = snapshots.filter((s) => s.observed_date >= startMs && s.observed_date < endMs && s.capture_status !== "MISSING");
  if (inCycle.length === 0) return null;
  return inCycle.reduce((a, b) => (b.observed_date > a.observed_date ? b : a));
}

function isStrictCycleEnd(snapshot, month, cutoffDay) {
  const { endMs } = snapshotRange(month, cutoffDay);
  return snapshot.observed_date >= endMs - MONTH_END_TOLERANCE_MS;
}

function round(n, digits) {
  return n === null ? null : Number(n.toFixed(digits));
}

/** 单店单月 KPI。 */
export function computeStoreMetrics(store, snapshots, newReviewsByDate, month, nowMs, cutoffDay = 0) {
  const prevMonth = previousMonth(month);
  const own = snapshots.filter((s) => s.store_id === store.store_id);
  const end = latestSnapshotInCycle(own, month, cutoffDay);
  const start = latestSnapshotInCycle(own, prevMonth, cutoffDay);
  const notes = [];

  const start_total = start ? Number(start.review_total) : null;
  const end_total = end ? Number(end.review_total) : null;
  const net_growth = start_total !== null && end_total !== null ? end_total - start_total : null;
  const growth_rate = net_growth !== null && start_total > 0 ? round(net_growth / start_total, 4) : null;
  const avg_rating_end = end && end.average_rating !== null && end.average_rating !== undefined ? Number(end.average_rating) : null;
  const avg_rating_start = start && start.average_rating !== null && start.average_rating !== undefined ? Number(start.average_rating) : null;
  const rating_delta = avg_rating_end !== null && avg_rating_start !== null ? round(avg_rating_end - avg_rating_start, 2) : null;

  let data_quality;
  if (!end) {
    data_quality = "MISSING";
    notes.push("本月无有效快照");
  } else if (end.source === "MANUAL") {
    data_quality = "MANUAL";
  } else if (!start) {
    data_quality = "PARTIAL";
    notes.push("缺少上月末快照，无法计算净增长");
  } else {
    data_quality = "COMPLETE";
  }
  if (end && !isStrictCycleEnd(end, month, cutoffDay)) notes.push(`非严格月末：本月快照日期 ${parisDateString(end.observed_date)}`);
  if (start && !isStrictCycleEnd(start, prevMonth, cutoffDay)) notes.push(`非严格月末：上月快照日期 ${parisDateString(start.observed_date)}`);
  if (net_growth !== null && net_growth < 0) notes.push(`累计数下降 ${net_growth}（评论被删除/隐藏或数据校正）`);
  if (net_growth !== null && newReviewsByDate !== null && newReviewsByDate !== net_growth) {
    notes.push(`净增长 ${net_growth} 与按创建日期新增 ${newReviewsByDate} 不一致`);
  }
  if (store.collection_mode === "SCRAPER" && newReviewsByDate !== null) {
    notes.push("按创建日期新增由页面相对时间推算，仅为近似值，且样本可能不完整");
  }
  if (end && end.capture_status === "NEED_REVIEW") notes.push("本月快照待总部核对");

  return {
    month_key: `${store.store_id}:${month}`,
    store_id: store.store_id,
    month,
    start_total,
    end_total,
    net_growth,
    new_reviews_by_date: newReviewsByDate,
    growth_rate,
    avg_rating_end,
    rating_delta,
    data_quality,
    anomaly_note: notes.join("；"),
    start_snapshot_date: start ? start.observed_date : null,
    end_snapshot_date: end ? end.observed_date : null,
    computed_at: nowMs,
  };
}

/** 把 Review_Daily 的每日计数按门店累加：周期（Paris 时区）内每天的总评论数。 */
export function countNewReviewsByStore(dailyRows, month, cutoffDay = 0) {
  const { startMs, endMs } = cycleRange(month, cutoffDay);
  const counts = new Map();
  for (const d of dailyRows) {
    const ms = Number(d.review_date);
    if (ms >= startMs && ms < endMs) counts.set(d.store_id, (counts.get(d.store_id) ?? 0) + Number(d.total_count));
  }
  return counts;
}

/** 已拍平的记录 → Monthly_Metrics 行。工作流与回填脚本共用。 */
export function computeMonthRows(stores, snapshots, dailyRows, month, nowMs, cutoffDay = 0, reassigned = []) {
  const counts = countNewReviewsByStore(dailyRows, month, cutoffDay);
  const adjustments = reassignmentAdjustments(reassigned);
  return stores.map((store) => {
    const hasDetail = store.collection_mode === "GBP_API" || store.collection_mode === "SCRAPER";
    const byDate = hasDetail ? (counts.get(store.store_id) ?? 0) : null;
    const row = computeStoreMetrics(store, snapshots, byDate, month, nowMs, cutoffDay);
    const moved = hasDetail ? (adjustments[store.store_id]?.total ?? 0) : 0;
    if (moved === 0) return row;
    // 谷歌自己的累计数和净增长不动，只修正「按创建日期新增」：审核员把评论改归属到别的门店
    const note = `含人工改归属 ${moved > 0 ? "+" : ""}${moved} 条`;
    return { ...row, new_reviews_by_date: byDate + moved, anomaly_note: [row.anomaly_note, note].filter(Boolean).join("；") };
  });
}

/** 从 firstMonth 到 lastMonth（含）的月份列表，如 2026-01 … 2026-10。 */
export function monthsBetween(firstMonth, lastMonth) {
  const months = [];
  for (let m = firstMonth; m <= lastMonth; m = nextMonth(m)) months.push(m);
  return months;
}

/**
 * storePages / snapshotPages / dailyPages：Lark search 分页输出（dailyPages 为 Review_Daily）。
 * 返回 Monthly_Metrics 行数组，并附带覆盖率汇总。
 */
export function run(storePages, snapshotPages, dailyPages, month, nowMs = Date.now(), cutoffDay = 0, reassigned = []) {
  const stores = collectLarkRecords(storePages).filter((s) => s.store_id && s.is_active === true); // Lark 不返回未勾选的复选框
  const snapshots = collectLarkRecords(snapshotPages).map((s) => ({ ...s, observed_date: Number(s.observed_date) }));
  const dailyRows = collectLarkRecords(dailyPages);
  const rows = computeMonthRows(stores, snapshots, dailyRows, month, nowMs, cutoffDay, reassigned);
  const covered = rows.filter((r) => r.data_quality !== "MISSING").length;
  return {
    month,
    rows,
    summary: {
      stores: rows.length,
      covered,
      coverage: rows.length ? round(covered / rows.length, 4) : null,
      total_end: rows.reduce((a, r) => a + (r.end_total ?? 0), 0),
      total_net_growth: rows.reduce((a, r) => a + (r.net_growth ?? 0), 0),
      missing: rows.filter((r) => r.data_quality === "MISSING").map((r) => r.store_id),
    },
  };
}
