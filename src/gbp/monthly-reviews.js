import { parisDateString, parisMonthRange } from "../lib/time.js";
import { starToNumber } from "../nodes/normalize-reviews.js";

const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

/** 全量分页后按 createTime 筛月；不按 updateTime 提前停止，不输出评论者信息。 */
export async function collectMonth(store, month, accessToken, { http = fetch } = {}) {
  const { startMs, endMs } = parisMonthRange(month);
  if (!/^accounts\/\d+\/locations\/\d+$/.test(store.gbp_location_id ?? "")) {
    throw new Error("缺少官方门店资源名 gbp_location_id（accounts/…/locations/…）");
  }
  if (!accessToken) throw new Error("缺少官方 Google 商家 OAuth 访问令牌");
  const reviews = [];
  const ids = new Set();
  const tokens = new Set();
  let pageToken = "";
  let total = null;
  let pages = 0;
  do {
    if (tokens.has(pageToken)) throw new Error("分页令牌重复，无法确认完整性");
    tokens.add(pageToken);
    const url = new URL(`https://mybusiness.googleapis.com/v4/${store.gbp_location_id}/reviews`);
    url.searchParams.set("pageSize", "50");
    url.searchParams.set("orderBy", "updateTime desc");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const res = await http(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) throw new Error(`Google 商家接口 HTTP ${res.status}，未完成采集`);
    const body = await res.json();
    if (!Number.isSafeInteger(body.totalReviewCount) || body.totalReviewCount < 0) {
      throw new Error("接口未返回有效的 totalReviewCount，无法核对完整性");
    }
    if (total === null) total = body.totalReviewCount;
    if (total !== body.totalReviewCount) throw new Error("分页期间评论总数变化，需重新核对");
    if (body.reviews !== undefined && !Array.isArray(body.reviews)) throw new Error("评论列表格式异常");
    for (const r of body.reviews ?? []) {
      const created = Date.parse(r.createTime);
      const updated = Date.parse(r.updateTime);
      const rating = starToNumber(r.starRating);
      if (typeof r.reviewId !== "string" || !r.reviewId ||
          typeof r.createTime !== "string" || !TIMESTAMP.test(r.createTime) || !Number.isFinite(created) ||
          typeof r.updateTime !== "string" || !TIMESTAMP.test(r.updateTime) || !Number.isFinite(updated) ||
          !Number.isInteger(rating) ||
          (r.comment !== undefined && typeof r.comment !== "string")) {
        throw new Error("存在缺失原始时间、ID、星级或格式异常的评论，不能标记完整");
      }
      if (ids.has(r.reviewId)) throw new Error("分页出现重复评论，无法确认完整性");
      ids.add(r.reviewId);
      if (created >= startMs && created < endMs) {
        reviews.push({
          store_id: store.store_id,
          google_review_id: r.reviewId,
          create_time: r.createTime,
          update_time: r.updateTime,
          created_date_paris: parisDateString(created),
          rating,
          review_text: r.comment ?? "",
        });
      }
    }
    pages += 1;
    if (body.nextPageToken !== undefined && typeof body.nextPageToken !== "string") {
      throw new Error("分页令牌格式异常");
    }
    pageToken = body.nextPageToken || "";
    if (pageToken) await new Promise((resolve) => setTimeout(resolve, 250));
  } while (pageToken);
  if (ids.size !== total) throw new Error(`数量核对失败：收到 ${ids.size} 条，接口总数 ${total}`);
  reviews.sort((a, b) => Date.parse(a.create_time) - Date.parse(b.create_time));
  return {
    store_id: store.store_id,
    status: "API_CURRENT_REVIEWS_VERIFIED",
    pages,
    api_total_review_count: total,
    unique_reviews_read: ids.size,
    month_review_count: reviews.length,
    reviews,
  };
}
