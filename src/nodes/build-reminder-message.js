import { collectLarkRecords } from "../lib/lark.js";

/** 生成 Lark 群机器人消息（text）。stores 为 Lark 查询分页输出。 */
export function run(pages, gate, formUrl) {
  const stores = collectLarkRecords(pages).filter((s) => s.store_id);
  if (stores.length === 0) return { skip: true, text: "" };
  const lines = stores.map((s) => `• ${s.store_id} ${s.store_name ?? ""}`.trimEnd());
  const when = gate.reason === "MONTH_START" ? "上月" : "本月";
  const text = [
    `【Google 评论月末录入提醒】目标月份：${gate.target_month}（${when}）`,
    `以下 ${stores.length} 家门店尚无 API 采集，请店长在 Google Maps 查看后填写评论总数、平均星级与截图：`,
    ...lines,
    formUrl ? `录入表单：${formUrl}` : "",
    "请在次月 2 日前完成，缺失门店将在月报中标记 MISSING。",
  ].filter(Boolean).join("\n");
  return { skip: false, text, store_count: stores.length };
}
