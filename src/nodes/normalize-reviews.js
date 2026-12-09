import { shortStoreName } from "../lib/store-name.js";
import { CYCLE_CUTOFF_DAY, cycleLabel, cycleMonthOf, parisDateString } from "../lib/time.js";
import { buildDailyCounts, windowStartMs, NEGATIVE_RATING_MAX } from "./daily-counts.js";

// 只有 3 星及以下的差评写入 Review_Records，并保留正文供店长跟进。

const STAR_MAP = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };

export function starToNumber(star) {
  if (typeof star === "number") return star >= 1 && star <= 5 ? star : null;
  return STAR_MAP[star] ?? null;
}

function toMs(iso) {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * 输入：GBP reviews.list 的所有分页响应（n8n HTTP 分页输出）与当前门店。
 * 输出：{ store_id, status, reviews[], snapshot, pages }。HTTP 节点失败时输出 FAILED。
 */
const DEFAULT_DAILY_WINDOW_DAYS = 70;

export function run(pages, store, nowMs = Date.now(), options = {}) {
  const dailyWindowDays = options.dailyWindowDays ?? DEFAULT_DAILY_WINDOW_DAYS;
  const failed = pages.find((p) => (p.json ?? p).error);
  if (failed) {
    const err = (failed.json ?? failed).error;
    return {
      store_id: store.store_id, status: "FAILED",
      error: typeof err === "string" ? err : err.message ?? JSON.stringify(err),
    };
  }
  const seen = new Map();
  let total = null;
  let avg = null;
  for (const page of pages) {
    const body = page.json ?? page;
    if (total === null && body.totalReviewCount !== undefined) total = Number(body.totalReviewCount);
    if (avg === null && body.averageRating !== undefined) avg = Number(body.averageRating);
    for (const r of body.reviews ?? []) {
      if (!r.reviewId) continue;
      const rating = starToNumber(r.starRating);
      const created = toMs(r.createTime);
      if (rating === null || created === null) continue;
      const key = `${store.store_id}:${r.reviewId}`;
      const reply = r.reviewReply ?? null;
      const replyUpdatedAt = reply ? toMs(reply.updateTime) : null;
      seen.set(key, {
        review_key: key,
        store_id: store.store_id,
        store_name: shortStoreName(store),
        google_review_id: r.reviewId,
        rating,
        created_at: created,
        cycle_label: cycleLabel(cycleMonthOf(created, CYCLE_CUTOFF_DAY), CYCLE_CUTOFF_DAY),
        updated_at: toMs(r.updateTime) ?? created,
        review_text: r.comment ?? "",
        has_reply: Boolean(reply),
        ...(reply?.comment ? { reply_text: reply.comment } : {}),
        ...(replyUpdatedAt !== null ? { reply_updated_at: replyUpdatedAt } : {}),
        source: "GOOGLE_API",
        last_seen_at: nowMs,
      });
    }
  }
  const all = [...seen.values()];
  const reviews = all.filter((r) => r.rating <= NEGATIVE_RATING_MAX);
  // 好评不入库，只保留键/星级/更新时间，用来发现「差评被改成好评」
  const positives = all
    .filter((r) => r.rating > NEGATIVE_RATING_MAX)
    .map((r) => ({ review_key: r.review_key, rating: r.rating, updated_at: r.updated_at }));
  const daily = buildDailyCounts(store.store_id, all, windowStartMs(nowMs, dailyWindowDays), nowMs);
  if (total === null) total = all.length;
  return {
    store_id: store.store_id,
    status: "OK",
    pages: pages.length,
    reviews,
    positives,
    daily,
    snapshot: {
      snapshot_key: `${store.store_id}:${parisDateString(nowMs)}`,
      store_id: store.store_id,
      observed_date: nowMs,
      review_total: total,
      average_rating: avg,
      source: "GOOGLE_API",
      captured_by: "n8n",
      capture_status: "OK",
    },
  };
}
