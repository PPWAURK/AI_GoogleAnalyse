import { collectLarkRecords } from "../lib/lark.js";

const MODES = new Set(["GBP_API", "PLACES_API", "SCRAPER", "MANUAL"]);

/** 把 Lark Stores 查询结果拆成每店一条，并做字段校验。校验失败的门店标记 SKIPPED 而不是中断。 */
export function run(pages) {
  const stores = collectLarkRecords(pages);
  return stores.map((s) => {
    const problems = [];
    if (!s.store_id) problems.push("store_id 为空");
    if (!MODES.has(s.collection_mode)) problems.push(`collection_mode 非法: ${s.collection_mode}`);
    if (s.collection_mode === "GBP_API" && !/^accounts\/[^/]+\/locations\/[^/]+$/.test(s.gbp_location_id ?? "")) {
      problems.push("gbp_location_id 必须形如 accounts/{id}/locations/{id}");
    }
    if (s.collection_mode === "SCRAPER" && !s.google_maps_url) problems.push("google_maps_url 为空");
    if (s.collection_mode === "PLACES_API" && !s.place_id) problems.push("place_id 为空");
    return {
      json: {
        record_id: s.record_id,
        store_id: s.store_id,
        store_name: s.store_name ?? "",
        collection_mode: problems.length ? "SKIPPED" : s.collection_mode,
        gbp_location_id: s.gbp_location_id ?? null,
        place_id: s.place_id ?? null,
        google_maps_url: s.google_maps_url ?? null,
        problems,
      },
    };
  });
}
