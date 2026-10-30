import { collectLarkRecords } from "../lib/lark.js";
import { parisMonthRange, parisDateString, previousMonth, daysInMonth } from "../lib/time.js";

const MONTH_END_TOLERANCE_DAYS = 3;

function latestSnapshotInMonth(snapshots, month) {
  const { startMs, endMs } = parisMonthRange(month);
  const inMonth = snapshots.filter((s) => s.observed_date >= startMs && s.observed_date < endMs && s.capture_status !== "MISSING");
  if (inMonth.length === 0) return null;
  return inMonth.reduce((a, b) => (b.observed_date > a.observed_date ? b : a));
}

function isStrictMonthEnd(snapshot, month) {
  const day = Number(parisDateString(snapshot.observed_date).slice(8, 10));
  return day > daysInMonth(month) - MONTH_END_TOLERANCE_DAYS;
}

function round(n, digits) {
  return n === null ? null : Number(n.toFixed(digits));
}

/** 单店单月 KPI。 */
export function computeStoreMetrics(store, snapshots, newReviewsByDate, month, nowMs) {
  const prevMonth = previousMonth(month);
  const own = snapshots.filter((s) => s.store_id === store.store_id);
  const end = latestSnapshotInMonth(own, month);
  const start = latestSnapshotInMonth(own, prevMonth);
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
  if (end && !isStrictMonthEnd(end, month)) notes.push(`非严格月末：本月快照日期 ${parisDateString(end.observed_date)}`);
  if (start && !isStrictMonthEnd(start, prevMonth)) notes.push(`非严格月末：上月快照日期 ${parisDateString(start.observed_date)}`);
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

/** 统计每店在该月（Paris 时区）按 created_at 的新增评论数。 */
export function countNewReviewsByStore(reviews, month) {
  const { startMs, endMs } = parisMonthRange(month);
  const counts = new Map();
  for (const r of reviews) {
    const ms = Number(r.created_at);
    if (ms >= startMs && ms < endMs) counts.set(r.store_id, (counts.get(r.store_id) ?? 0) + 1);
  }
  return counts;
}

/**
 * storePages / snapshotPages / reviewPages：Lark search 分页输出。
 * 返回 Monthly_Metrics 行数组，并附带覆盖率汇总。
 */
export function run(storePages, snapshotPages, reviewPages, month, nowMs = Date.now()) {
  const stores = collectLarkRecords(storePages).filter((s) => s.store_id && s.is_active !== false);
  const snapshots = collectLarkRecords(snapshotPages).map((s) => ({ ...s, observed_date: Number(s.observed_date) }));
  const reviews = collectLarkRecords(reviewPages);
  const counts = countNewReviewsByStore(reviews, month);

  const rows = stores.map((store) => {
    const hasDetail = store.collection_mode === "GBP_API" || store.collection_mode === "SCRAPER";
    const byDate = hasDetail ? (counts.get(store.store_id) ?? 0) : null;
    return computeStoreMetrics(store, snapshots, byDate, month, nowMs);
  });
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
