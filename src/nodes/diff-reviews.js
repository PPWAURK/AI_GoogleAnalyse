/**
 * 比较标准化评论与 Lark 中已有记录，产出 batch_create / batch_update 的请求体。
 * existing: [{ record_id, review_key, rating, updated_at, has_reply }]
 * positives: 本次抓到的好评 [{ review_key, rating, updated_at }]；只用来更新库里已有的差评
 * （顾客把差评改成好评时，库里的星级要跟着更新），好评本身不会被新建。
 */
export function run(reviews, existing, positives = []) {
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
    // 更新时不写 store_id / store_name：审核员手动改过的门店归属不能被覆盖
    const { store_id, store_name, ...refreshed } = r;
    const fields = changed ? refreshed : { last_seen_at: r.last_seen_at };
    toUpdate.push({ record_id: prev.record_id, fields });
  }
  for (const p of positives) {
    const prev = byKey.get(p.review_key);
    if (prev && Number(prev.rating) !== p.rating) {
      toUpdate.push({ record_id: prev.record_id, fields: { rating: p.rating, updated_at: p.updated_at } });
    }
  }
  return { toCreate, toUpdate, unchanged: toUpdate.filter((u) => Object.keys(u.fields).length === 1).length };
}
