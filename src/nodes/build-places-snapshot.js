import { parisDateString } from "../lib/time.js";

/** Places API (New) Place Details 响应 → Snapshot 载荷。 */
export function run(response, store, nowMs = Date.now()) {
  const body = response.json ?? response;
  if (body.error) {
    const err = body.error;
    return { store_id: store.store_id, status: "FAILED", error: err.message ?? JSON.stringify(err) };
  }
  if (typeof body.userRatingCount !== "number") {
    return { store_id: store.store_id, status: "FAILED", error: "Places 响应缺少 userRatingCount，检查 FieldMask" };
  }
  return {
    store_id: store.store_id,
    status: "OK",
    snapshot: {
      snapshot_key: `${store.store_id}:${parisDateString(nowMs)}`,
      store_id: store.store_id,
      observed_date: nowMs,
      review_total: body.userRatingCount,
      average_rating: typeof body.rating === "number" ? body.rating : null,
      source: "PLACES_API",
      captured_by: "n8n",
      capture_status: "OK",
    },
  };
}
