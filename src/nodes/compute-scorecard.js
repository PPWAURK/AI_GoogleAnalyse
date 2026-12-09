import { collectLarkRecords } from "../lib/lark.js";
import { cycleLabel, cycleRange } from "../lib/time.js";
import { shortStoreName } from "../lib/store-name.js";
import { reassignmentAdjustments } from "../lib/reassign.js";

const BONUS_POINTS = 2;
const MID_RATE = 0.05;
const HIGH_RATE = 0.15;
const LOW_PENALTY = -1;
const MID_PENALTY = -3;
const HIGH_PENALTY = -5;

function round(n, digits) {
  return n === null ? null : Number(n.toFixed(digits));
}

/** 差评比例 → 扣分：0 → 0；<5% → -1；5%~15% → -3；≥15% → -5。 */
export function negativePenalty(rate) {
  if (rate === null || rate <= 0) return 0;
  if (rate >= HIGH_RATE) return HIGH_PENALTY;
  if (rate >= MID_RATE) return MID_PENALTY;
  return LOW_PENALTY;
}

const MET_RATE = 1;
const MID_COMPLETION = 0.6;

/** 完成率 = 新增评论 / 要求；按 ≥100% / 60–99% / <60% 拆成三列，仪表盘堆叠条形图每列一个颜色。 */
export function completionFields(total, target) {
  const rate = target > 0 ? round(total / target, 4) : null;
  const inBand = (ok) => (rate !== null && ok(rate) ? rate : null);
  return {
    completion_rate: rate,
    completion_met: inBand((r) => r >= MET_RATE),
    completion_mid: inBand((r) => r >= MID_COMPLETION && r < MET_RATE),
    completion_low: inBand((r) => r < MID_COMPLETION),
  };
}

/** 单店 Google 部分得分。案例得分与总分由 Lark 公式字段计算。cycleDaily 为该周期内的 Review_Daily 行。 */
export function computeScorecard(store, cycleDaily, month, nowMs, adjustment = { total: 0, negative: 0 }) {
  const target = store.monthly_review_target === undefined || store.monthly_review_target === null
    ? null
    : Number(store.monthly_review_target);
  const mine = cycleDaily.filter((d) => d.store_id === store.store_id);
  const total = mine.reduce((sum, d) => sum + Number(d.total_count), 0) + adjustment.total;
  const negative = mine.reduce((sum, d) => sum + Number(d.negative_count), 0) + adjustment.negative;
  const rate = total > 0 ? round(negative / total, 4) : null;
  const penalty = negativePenalty(rate);
  const bonus = target !== null && total >= target && negative === 0 ? BONUS_POINTS : 0;
  const notes = [];
  if (target === null) notes.push("未设置评论数要求，无法判断达标加分");
  return {
    score_key: `${store.store_id}:${month}`,
    store_id: store.store_id,
    store_name: shortStoreName(store),
    month,
    review_target: target,
    new_reviews: total,
    negative_count: negative,
    ...completionFields(total, target),
    negative_rate: rate,
    review_penalty: penalty,
    target_bonus: bonus,
    google_score: penalty + bonus,
    score_note: notes.join("；"),
    computed_at: nowMs,
  };
}

/** storePages / dailyPages：Lark search 分页输出（dailyPages 为 Review_Daily）。 */
export function run(storePages, dailyPages, month, cutoffDay, nowMs = Date.now(), reassigned = []) {
  const { startMs, endMs } = cycleRange(month, cutoffDay);
  const stores = collectLarkRecords(storePages).filter((s) => s.store_id && s.is_active === true); // Lark 不返回未勾选的复选框
  const days = collectLarkRecords(dailyPages).filter((d) => {
    const ms = Number(d.review_date);
    return ms >= startMs && ms < endMs;
  });
  const adjustments = reassignmentAdjustments(reassigned);
  return { month, rows: stores.map((store) => ({ ...computeScorecard(store, days, month, nowMs, adjustments[store.store_id]), cycle_label: cycleLabel(month, cutoffDay) })) };
}
