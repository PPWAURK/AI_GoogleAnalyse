const NEGATIVE_MAX_RATING = 3;

/**
 * 审核员手改过门店的评论：review_key 前缀是 Google 收集时的门店，store_id 是现在归属的门店。
 * Review_Daily 按收集时的门店计数，所以要把这些评论从原门店减掉、加到现门店，得分才跟着人工归属走。
 */
export function reassignmentAdjustments(reviews) {
  const adjust = {};
  const add = (storeId, total, negative) => {
    const current = adjust[storeId] ?? { total: 0, negative: 0 };
    adjust[storeId] = { total: current.total + total, negative: current.negative + negative };
  };
  for (const review of reviews) {
    const origin = typeof review.review_key === "string" ? review.review_key.split(":")[0] : "";
    if (!origin || !review.store_id || origin === review.store_id) continue;
    const negative = Number(review.rating) <= NEGATIVE_MAX_RATING ? 1 : 0;
    add(origin, -1, -negative);
    add(review.store_id, 1, negative);
  }
  return adjust;
}
