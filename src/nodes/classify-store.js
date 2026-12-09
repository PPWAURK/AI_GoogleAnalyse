// 给一家店还没分类的差评分类并写回 Lark。每日工作流 E 和月报工作流 D 共用。
import { NO_TEXT_RESULT, classifyReviews, reasonFields, selectUnclassified } from "./ai-classify.js";
import { syncFeedback } from "./feedback.js";
import { shortStoreName } from "../lib/store-name.js";
import { larkTextFilter } from "../lib/lark.js";
import { parisDateString } from "../lib/time.js";

const WRITE_BATCH = 100;

async function writeInBatches(lark, table, updates) {
  for (let i = 0; i < updates.length; i += WRITE_BATCH) await lark.batchUpdate(table, updates.slice(i, i + WRITE_BATCH));
}

/** 给传入的评论补分类（已分类的跳过），写回 Lark，返回带分类的评论列表和统计。 */
export async function classifyReviewList(reviews, lark, table, callModel, examples = []) {
  const { todo, noText } = selectUnclassified(reviews);
  const { results, failed } = todo.length > 0 ? await classifyReviews(todo, callModel, { examples }) : { results: [], failed: [] };
  const byId = new Map(reviews.map((r) => [r.google_review_id, r]));
  const all = [...results, ...noText.map((r) => ({ id: r.google_review_id, ...NO_TEXT_RESULT }))];
  const updates = all.map((r) => ({ record_id: byId.get(r.id).record_id, fields: { classification: r.categories, ai_reason: r.reason, ...reasonFields(r.categories) } }));
  await writeInBatches(lark, table, updates);
  const classified = new Map(all.map((r) => [r.id, r.categories]));
  return {
    reviews: reviews.map((r) => (classified.has(r.google_review_id) ? { ...r, classification: classified.get(r.google_review_id) } : r)),
    classified: all.length,
    failed,
  };
}

/** store_name 只是 store_id 的显示名：审核员手改过 store_id 后，名字会对不上，这里按 store_id 补正。 */
async function syncStoreNames(rows, store, lark, table) {
  const name = shortStoreName(store);
  const updates = rows
    .filter((r) => r.store_id === store.store_id && r.store_name !== name)
    .map((r) => ({ record_id: r.record_id, fields: { store_name: name } }));
  await writeInBatches(lark, table, updates);
  return updates.length;
}

/**
 * 每日分类：只处理 fromDate（YYYY-MM-DD，巴黎日期）及之后创建的差评，历史差评不动。
 * 失败只记在返回值里，不抛出，方便循环继续下一家店。
 */
export async function classifyStoreReviews({ store, fromDate, lark, table, callModel }) {
  const out = { store_id: store.store_id, classified: 0, failed: 0, feedback_applied: 0, store_names_fixed: 0 };
  try {
    const feedback = await syncFeedback({ lark, table, storeId: store.store_id }); // 先应用审核员的修正，再读待分类评论
    const own = (await lark.search(table, [larkTextFilter("store_id", store.store_id)])).filter((r) => r.store_id === store.store_id);
    out.store_names_fixed = await syncStoreNames(own, store, lark, table);
    const rows = own.filter((r) => r.created_at && parisDateString(Number(r.created_at)) >= fromDate);
    const done = await classifyReviewList(rows, lark, table, callModel, feedback.examples);
    return { ...out, classified: done.classified, failed: done.failed.length, feedback_applied: feedback.applied };
  } catch (err) {
    return { ...out, error: err.message };
  }
}
