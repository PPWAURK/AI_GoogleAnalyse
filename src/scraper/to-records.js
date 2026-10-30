import { parseRelativeTime } from "./parse.js";
import { parisDateString } from "../lib/time.js";

/**
 * 抓取结果 → Review_Records 行 + Snapshot。
 * created_at 由相对时间推算，只是近似值（标 created_at_approx）；评论者姓名不采集。
 */
export function toRecords(scraped, store, nowMs = Date.now(), keepText = false) {
  const reviews = [];
  for (const r of scraped.reviews) {
    if (!r.id || r.rating === null) continue;
    const created = parseRelativeTime(r.timeText, nowMs);
    reviews.push({
      review_key: `${store.store_id}:${r.id}`,
      store_id: store.store_id,
      google_review_id: r.id,
      rating: r.rating,
      created_at: created,
      created_at_approx: true,
      review_text: keepText ? r.text : "",
      has_reply: Boolean(r.hasReply),
      source: "SCRAPER",
      first_seen_at: nowMs,
      last_seen_at: nowMs,
    });
  }
  return {
    store_id: store.store_id,
    status: "OK",
    limited: scraped.limited,
    reviews,
    snapshot: {
      snapshot_key: `${store.store_id}:${parisDateString(nowMs)}`,
      store_id: store.store_id,
      observed_date: nowMs,
      review_total: scraped.total,
      average_rating: scraped.rating,
      source: "SCRAPER",
      captured_by: "scraper",
      capture_status: scraped.limited ? "NEED_REVIEW" : "OK",
    },
  };
}

/**
 * 与已有记录比较。相对时间每天都在漂移，所以已存在的评论不重写 created_at / first_seen_at，
 * 只在星级或回复状态变化时更新，否则只刷新 last_seen_at。
 */
export function diffScraped(rows, existing) {
  const byKey = new Map(existing.map((e) => [e.review_key, e]));
  const toCreate = [];
  const toUpdate = [];
  for (const r of rows) {
    const prev = byKey.get(r.review_key);
    if (!prev) {
      toCreate.push({ fields: r });
      continue;
    }
    const changed = Number(prev.rating) !== r.rating || Boolean(prev.has_reply) !== r.has_reply;
    const fields = changed
      ? { rating: r.rating, has_reply: r.has_reply, last_seen_at: r.last_seen_at }
      : { last_seen_at: r.last_seen_at };
    toUpdate.push({ record_id: prev.record_id, fields });
  }
  return { toCreate, toUpdate };
}
