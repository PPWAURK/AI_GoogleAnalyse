import { parisDayInfo, isLastWorkdayOfMonth, previousMonth } from "../lib/time.js";

/** 每日运行；仅在“当月最后一个工作日”或“每月 1 日”放行，并给出要录入的目标月份。 */
export function run(nowMs = Date.now(), force = false) {
  const info = parisDayInfo(nowMs);
  const month = info.date.slice(0, 7);
  if (info.day === 1) return { proceed: true, reason: "MONTH_START", target_month: previousMonth(month), today: info.date };
  if (isLastWorkdayOfMonth(info.date)) return { proceed: true, reason: "LAST_WORKDAY", target_month: month, today: info.date };
  if (force) return { proceed: true, reason: "FORCED", target_month: month, today: info.date };
  return { proceed: false, reason: "NOT_DUE", target_month: month, today: info.date };
}
