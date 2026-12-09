// Lark Base → ZHAO's family 一次性迁移：哪些 Lark 表搬到哪张后端表、只带后端认识的字段。
// 字段清单与后端 apps/backend/src/google-reviews/pipeline/table-registry.ts 一致；
// 人员字段（manager、reviewer、reviewed_by、submitted_by）和公式字段不搬，改在网页上重新指定。

export const MIGRATION_TABLES = [
  { table: "stores", env: "LARK_STORES_TABLE_ID", key: "store_id", fields: ["store_id", "store_name", "region", "google_maps_url", "gbp_location_id", "place_id", "collection_mode", "is_active", "monthly_review_target", "last_sync_at", "last_sync_status"] },
  { table: "review_records", env: "LARK_REVIEWS_TABLE_ID", key: "review_key", fields: ["review_key", "store_id", "store_name", "google_review_id", "rating", "created_at", "cycle_label", "updated_at", "created_at_approx", "first_seen_at", "review_text", "has_reply", "reply_text", "reply_updated_at", "source", "last_seen_at", "classification", "ai_reason", "SERVICE", "AMBIANCE", "QUALITE", "HYGIENE", "SECURITE_ALIMENTAIRE", "INDISPONIBLE", "status", "manager_note", "product", "reviewer_categories", "feedback_note"] },
  { table: "review_daily", env: "LARK_DAILY_TABLE_ID", key: "daily_key", fields: ["daily_key", "store_id", "review_date", "total_count", "negative_count", "updated_at"] },
  { table: "snapshots", env: "LARK_SNAPSHOTS_TABLE_ID", key: "snapshot_key", fields: ["snapshot_key", "store_id", "observed_date", "review_total", "average_rating", "source", "captured_by", "evidence_url", "capture_status"] },
  { table: "monthly_metrics", env: "LARK_METRICS_TABLE_ID", key: "month_key", fields: ["month_key", "store_id", "month", "start_total", "end_total", "net_growth", "new_reviews_by_date", "growth_rate", "avg_rating_end", "rating_delta", "review_per_1000_orders", "data_quality", "anomaly_note", "start_snapshot_date", "end_snapshot_date", "computed_at"] },
  { table: "store_scorecard", env: "LARK_SCORECARD_TABLE_ID", key: "score_key", fields: ["score_key", "store_id", "store_name", "month", "cycle_label", "review_target", "new_reviews", "negative_count", "completion_rate", "completion_met", "completion_mid", "completion_low", "negative_rate", "review_penalty", "target_bonus", "google_score", "case_count", "score_note", "computed_at"] },
  { table: "ai_reports", env: "LARK_AI_REPORTS_TABLE_ID", key: "report_key", fields: ["report_key", "store_id", "store_name", "recap", "negative_reviews", "month", "cycle_label", "summary", "positive_topics", "negative_topics", "verified_facts", "hypotheses", "evidence_refs", "recommendations", "confidence", "status", "reviewed_at"] },
];

const isEmpty = (v) => v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);

/**
 * 拍平后的 Lark 行 → 后端 batch_create 记录。只保留白名单字段、去掉空值；
 * 没有业务键的行（Lark 里的空行）跳过并计数。
 */
export function toZhaoRecords(spec, rows) {
  const records = [];
  let skipped = 0;
  for (const row of rows) {
    const fields = {};
    for (const name of spec.fields) {
      if (!isEmpty(row[name])) fields[name] = row[name];
    }
    if (isEmpty(fields[spec.key])) {
      skipped += 1;
      continue;
    }
    records.push({ fields });
  }
  return { records, skipped };
}

/** Lark 里同一业务键可能有重复行（历史上手工复制过）；后端按键 upsert，所以只算唯一键数。 */
export function uniqueKeyCount(spec, records) {
  return new Set(records.map((r) => r.fields[spec.key])).size;
}
