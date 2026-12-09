// 审核员对 AI 分类的反馈：审核员在 Review_Records 的 reviewer_categories 里选出正确类别（可在 feedback_note 写原因）。
// 1) 把修正写回 classification 和 6 个 1/0 列，仪表盘随之变化；2) 把最近的修正作为案例发给模型，之后的分类会参考。
import { CATEGORIES, reasonFields } from "./ai-classify.js";

const FEEDBACK_MAX_CATEGORIES = 3;
const FEEDBACK_MAX_EXAMPLES = 20;
const FEEDBACK_MAX_TEXT = 300;
const FEEDBACK_MAX_NOTE = 120;
const FEEDBACK_WRITE_BATCH = 100;

const FEEDBACK_FILTER = [{ field_name: "reviewer_categories", operator: "isNotEmpty", value: [] }];
const feedbackList = (value) => (Array.isArray(value) ? value : value ? [value] : []);

/** 审核员选的类别：只留 6 类之内的、去重、最多 3 个。 */
export function reviewerCategories(row) {
  return [...new Set(feedbackList(row.reviewer_categories))].filter((c) => CATEGORIES.includes(c)).slice(0, FEEDBACK_MAX_CATEGORIES);
}

const sameCategorySet = (a, b) => a.length === b.length && a.every((c) => b.includes(c));

/** 审核员的类别和现有分类不一致的行 → 要写回的更新。已一致的不动，所以可以每天重复运行。 */
export function feedbackUpdates(rows) {
  return rows
    .map((row) => ({ row, categories: reviewerCategories(row) }))
    .filter(({ row, categories }) => categories.length > 0 && !sameCategorySet(categories, feedbackList(row.classification)))
    .map(({ row, categories }) => ({ record_id: row.record_id, fields: { classification: categories, ...reasonFields(categories) } }));
}

/** 最近的若干条修正，整理成发给模型的案例。只含原文、星级、正确类别和说明，不含评论者姓名或门店。 */
export function feedbackExamples(rows, max = FEEDBACK_MAX_EXAMPLES) {
  return rows
    .filter((row) => reviewerCategories(row).length > 0 && typeof row.review_text === "string" && row.review_text.trim() !== "")
    .sort((a, b) => Number(b.created_at ?? 0) - Number(a.created_at ?? 0))
    .slice(0, max)
    .map((row) => ({
      text: row.review_text.trim().slice(0, FEEDBACK_MAX_TEXT),
      rating: row.rating,
      categories: reviewerCategories(row),
      note: typeof row.feedback_note === "string" ? row.feedback_note.trim().slice(0, FEEDBACK_MAX_NOTE) : "",
    }));
}

/**
 * 读出全部有反馈的评论：这家店的修正写回 Lark，所有店的修正都作为案例返回。
 * 必须在读取待分类评论之前调用，这样审核员改过的评论不会被模型再分一次。
 */
export async function syncFeedback({ lark, table, storeId }) {
  const rows = (await lark.search(table, FEEDBACK_FILTER)).filter((row) => reviewerCategories(row).length > 0);
  const updates = feedbackUpdates(rows.filter((row) => row.store_id === storeId));
  for (let i = 0; i < updates.length; i += FEEDBACK_WRITE_BATCH) await lark.batchUpdate(table, updates.slice(i, i + FEEDBACK_WRITE_BATCH));
  return { applied: updates.length, examples: feedbackExamples(rows) };
}
