const BRAND_PREFIX = /^La Taverne de Zhao\s*[-–]\s*/i;

/** 图表用的短店名：去掉品牌前缀；没有店名时退回 store_id。 */
export function shortStoreName(store) {
  const name = String(store.store_name ?? "").replace(BRAND_PREFIX, "").trim();
  return name || store.store_id;
}
