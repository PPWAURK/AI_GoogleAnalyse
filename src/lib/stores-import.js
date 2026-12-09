// 把本地门店清单（data/stores.json）转成 Lark Stores 表的行，并按 store_id 写入。

const GBP_ID_RE = /^accounts\/\d+\/locations\/\d+$/;

function toRow(store, target) {
  if (!GBP_ID_RE.test(store.gbp_location_id ?? "")) {
    throw new Error(`${store.store_id}: gbp_location_id must look like accounts/{id}/locations/{id}, got "${store.gbp_location_id}"`);
  }
  return {
    store_id: store.store_id,
    store_name: store.store_name,
    gbp_location_id: store.gbp_location_id,
    collection_mode: "GBP_API",
    is_active: store.is_active !== false,
    monthly_review_target: target,
    ...(store.google_maps_url ? { google_maps_url: { link: store.google_maps_url, text: "Google Maps" } } : {}),
  };
}

/** targets：{ store_id: 每月评论数要求 }。任何一店缺目标都直接报错。 */
export function buildStoreRows(stores, targets) {
  const seen = new Set();
  return stores.map((store) => {
    if (seen.has(store.store_id)) throw new Error(`Duplicate store_id ${store.store_id}`);
    seen.add(store.store_id);
    const target = targets[store.store_id];
    if (!Number.isFinite(target)) throw new Error(`${store.store_id}: missing monthly_review_target in store-targets.json`);
    return toRow(store, target);
  });
}

/** client 需提供 upsertByKey(tableId, keyField, fields)。 */
export async function importStores(client, tableId, rows) {
  const out = { created: 0, updated: 0 };
  for (const row of rows) {
    const result = await client.upsertByKey(tableId, "store_id", row);
    out[result] += 1;
  }
  return out;
}

const FIELD_TYPE_URL = 15;

/**
 * 按表里字段的真实类型调整写入值：链接字段写 {link,text}，文本字段写纯字符串；
 * 行里出现表中不存在的字段时直接报错，避免 Lark 返回难懂的转换错误。
 */
export function adaptRowsToFields(rows, fields) {
  const typeByName = new Map(fields.map((f) => [f.field_name, f.type]));
  return rows.map((row) => {
    const missing = Object.keys(row).filter((k) => !typeByName.has(k));
    if (missing.length > 0) throw new Error(`Stores 表缺少字段：${missing.join(", ")}`);
    return Object.fromEntries(Object.entries(row).map(([key, value]) => {
      const isLink = value !== null && typeof value === "object" && "link" in value;
      return [key, isLink && typeByName.get(key) !== FIELD_TYPE_URL ? value.link : value];
    }));
  });
}
