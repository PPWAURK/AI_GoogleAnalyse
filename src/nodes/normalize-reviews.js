import { parisDateString } from "../lib/time.js";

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
export function run(pages, store, nowMs = Date.now(), keepText = false) {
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
      seen.set(key, {
        review_key: key,
        store_id: store.store_id,
        google_review_id: r.reviewId,
        rating,
        created_at: created,
        updated_at: toMs(r.updateTime) ?? created,
        review_text: keepText ? (r.comment ?? "") : "",
        has_reply: Boolean(r.reviewReply),
        source: "GOOGLE_API",
        last_seen_at: nowMs,
      });
    }
  }
  const reviews = [...seen.values()];
  if (total === null) total = reviews.length;
  return {
    store_id: store.store_id,
    status: "OK",
    pages: pages.length,
    reviews,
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
