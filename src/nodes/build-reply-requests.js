import { collectLarkRecords } from "../lib/lark.js";

const GBP_LOCATION = /^accounts\/[^/]+\/locations\/[^/]+$/;
const REPLY_MAX = 4096;

/**
 * 把后端里 reply_status=PENDING 的评论与门店 GBP 位置配对，生成要发给 Google 的回复请求。
 * 缺少 review id、位置或文本的请求不发，直接标记 FAILED，避免卡在 PENDING。
 */
export function run(pendingPages, storePages) {
  const stores = new Map(collectLarkRecords(storePages).map((s) => [s.store_id, s.gbp_location_id]));
  const send = [];
  const rejected = [];
  for (const r of collectLarkRecords(pendingPages)) {
    const comment = String(r.reply_request_text ?? "").trim();
    const location = stores.get(r.store_id);
    const problem = !r.google_review_id ? "缺少 Google 评论 ID"
      : !GBP_LOCATION.test(location ?? "") ? "门店缺少 GBP 位置"
      : !comment || comment.length > REPLY_MAX ? "回复内容无效"
      : null;
    if (problem) rejected.push({ record_id: r.record_id, error: problem });
    else send.push({ record_id: r.record_id, url_path: `${location}/reviews/${r.google_review_id}/reply`, comment });
  }
  return { send, rejected };
}

/** 把 Google 的回复结果转成要写回后端的字段更新（SENT 同步 has_reply/reply_text，FAILED 记录原因）。 */
export function buildResultUpdates(send, responses, rejected, nowMs) {
  const updates = rejected.map((r) => ({ record_id: r.record_id, fields: { reply_status: "FAILED", reply_error: r.error.slice(0, 250) } }));
  send.forEach((req, i) => {
    const res = responses[i]?.json ?? {};
    if (res.error || !res.comment) {
      const msg = res.error?.message ?? res.error ?? "Google 未返回回复";
      updates.push({ record_id: req.record_id, fields: { reply_status: "FAILED", reply_error: String(msg).slice(0, 250) } });
    } else {
      updates.push({ record_id: req.record_id, fields: { reply_status: "SENT", reply_error: "", has_reply: true, reply_text: req.comment, reply_updated_at: nowMs } });
    }
  });
  return updates;
}
