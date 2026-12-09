import { parisDateString, parisLocalToUtcMs } from "../lib/time.js";

/** 3 星及以下视为差评。 */
export const NEGATIVE_RATING_MAX = 3;
const DAY_MS = 86400000;

function parisMidnightMs(dateString) {
  const [y, m, d] = dateString.split("-").map(Number);
  return parisLocalToUtcMs(y, m, d);
}

/** 今天往前 days 天的巴黎时间 00:00（UTC 毫秒）。 */
export function windowStartMs(nowMs, days) {
  return parisMidnightMs(parisDateString(nowMs - days * DAY_MS));
}

/**
 * 把一家店的全部评论按（巴黎时区）创建日期汇总：总数与差评数。
 * 只输出窗口内的日期，避免每次运行重写全部历史。
 */
export function buildDailyCounts(storeId, reviews, startMs, nowMs) {
  const byDate = new Map();
  for (const r of reviews) {
    if (r.created_at < startMs) continue;
    const date = parisDateString(r.created_at);
    const day = byDate.get(date) ?? { total: 0, negative: 0 };
    day.total += 1;
    if (r.rating <= NEGATIVE_RATING_MAX) day.negative += 1;
    byDate.set(date, day);
  }
  return [...byDate.entries()].map(([date, day]) => ({
    daily_key: `${storeId}:${date}`,
    store_id: storeId,
    review_date: parisMidnightMs(date),
    total_count: day.total,
    negative_count: day.negative,
    updated_at: nowMs,
  }));
}

/**
 * 对比新算出的每日计数与 Lark 里已有的行。
 * 窗口内已有但这次没算出的日期（评论被删）会被清零，而不是保留旧值。
 */
export function diffDaily(computed, existing, nowMs) {
  const existingByKey = new Map(existing.map((e) => [e.daily_key, e]));
  const seen = new Set();
  const toCreate = [];
  const toUpdate = [];
  let unchanged = 0;
  for (const row of computed) {
    seen.add(row.daily_key);
    const prev = existingByKey.get(row.daily_key);
    if (!prev) toCreate.push({ fields: row });
    else if (Number(prev.total_count) !== row.total_count || Number(prev.negative_count) !== row.negative_count) {
      toUpdate.push({ record_id: prev.record_id, fields: { total_count: row.total_count, negative_count: row.negative_count, updated_at: nowMs } });
    } else unchanged += 1;
  }
  for (const prev of existing) {
    if (seen.has(prev.daily_key)) continue;
    if (Number(prev.total_count) === 0 && Number(prev.negative_count) === 0) { unchanged += 1; continue; }
    toUpdate.push({ record_id: prev.record_id, fields: { total_count: 0, negative_count: 0, updated_at: nowMs } });
  }
  return { toCreate, toUpdate, unchanged };
}
