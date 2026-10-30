/** 汇总 Workflow A 每店结果，生成 Lark 通知文本。 */
export function run(results, runDate) {
  const ok = results.filter((r) => r.status === "OK");
  const failed = results.filter((r) => r.status === "FAILED");
  const skipped = results.filter((r) => r.status === "SKIPPED");
  const created = ok.reduce((a, r) => a + (r.created ?? 0), 0);
  const updated = ok.reduce((a, r) => a + (r.updated ?? 0), 0);
  const lines = [
    `【Google 评论每日采集】${runDate}`,
    `成功 ${ok.length} 店，失败 ${failed.length} 店，跳过 ${skipped.length} 店；新增评论 ${created} 条，更新 ${updated} 条。`,
  ];
  for (const f of failed) lines.push(`✗ ${f.store_id}: ${f.error}`);
  for (const s of skipped) lines.push(`– ${s.store_id}: ${(s.problems ?? []).join("，") || "非 API 模式（MANUAL 或 SCRAPER）"}`);
  return { text: lines.join("\n"), ok: ok.length, failed: failed.length, skipped: skipped.length, notify: failed.length > 0 || created > 0 };
}
