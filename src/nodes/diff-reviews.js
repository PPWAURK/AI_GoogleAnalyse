/**
 * 比较标准化评论与 Lark 中已有记录，产出 batch_create / batch_update 的请求体。
 * existing: [{ record_id, review_key, rating, updated_at, has_reply }]
 */
export function run(reviews, existing) {
  const byKey = new Map(existing.map((e) => [e.review_key, e]));
  const toCreate = [];
  const toUpdate = [];
  for (const r of reviews) {
    const prev = byKey.get(r.review_key);
    if (!prev) {
      toCreate.push({ fields: r });
      continue;
    }
    const changed =
      Number(prev.rating) !== r.rating ||
      Number(prev.updated_at) !== r.updated_at ||
      Boolean(prev.has_reply) !== r.has_reply;
    // 不变的记录只刷新 last_seen_at，减少写入体积
    const fields = changed ? r : { last_seen_at: r.last_seen_at };
    toUpdate.push({ record_id: prev.record_id, fields });
  }
  return { toCreate, toUpdate, unchanged: toUpdate.filter((u) => Object.keys(u.fields).length === 1).length };
}
