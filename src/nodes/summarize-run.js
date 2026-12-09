import { parisDateString } from "../lib/time.js";

const RECENT_DAYS = 3; // 只有最近几天的差评才逐条推送，避免首次回填时刷屏
const MAX_LISTED = 10;
const EXCERPT_CHARS = 80;
const DAY_MS = 86400000;

function excerpt(text) {
  const body = String(text ?? "").replace(/^\(Translated by Google\)\s*/i, "").split(/\(Original\)/i)[0].replace(/\s+/g, " ").trim();
  if (body === "") return "(note seule, sans texte)";
  return body.length > EXCERPT_CHARS ? `${body.slice(0, EXCERPT_CHARS)}…` : body;
}

/** 12-04 → 04/12（法式日/月）。 */
function frenchDay(ms) {
  const [, month, day] = parisDateString(ms).split("-");
  return `${day}/${month}`;
}

function negativeLine(r) {
  return `• ${r.rating}★ ${r.store_name ?? r.store_id} | ${frenchDay(Number(r.created_at))} | ${excerpt(r.review_text)}`;
}

/** 汇总 Workflow A 每店结果，生成 Lark 通知文本。 */
/** 最近几天新入库的差评（新的在前），以及更早的历史差评数量。 */
export function recentNegatives(results, nowMs) {
  const allNew = results.filter((r) => r.status === "OK").flatMap((r) => r.new_negatives ?? []);
  const cutoff = nowMs - RECENT_DAYS * DAY_MS;
  const recent = allNew.filter((r) => Number(r.created_at) >= cutoff).sort((a, b) => Number(b.created_at) - Number(a.created_at));
  return { recent, older: allNew.length - recent.length };
}

/** 差评清单文本行：最多列 MAX_LISTED 条，其余只给数量。 */
export function negativeLines(recent) {
  const lines = [`${recent.length} ${recent.length > 1 ? "nouveaux avis négatifs" : "nouvel avis négatif"}, merci aux responsables de suivre :`, ...recent.slice(0, MAX_LISTED).map(negativeLine)];
  if (recent.length > MAX_LISTED) lines.push(`${recent.length - MAX_LISTED} autre(s) à consulter dans Review_Records.`);
  return lines;
}

export function run(results, runDate, nowMs = Date.now()) {
  const ok = results.filter((r) => r.status === "OK");
  const failed = results.filter((r) => r.status === "FAILED");
  const skipped = results.filter((r) => r.status === "SKIPPED");
  const created = ok.reduce((a, r) => a + (r.created ?? 0), 0);
  const updated = ok.reduce((a, r) => a + (r.updated ?? 0), 0);
  const lines = [
    `[Avis Google – collecte quotidienne] ${runDate.split("-").reverse().join("/")}`,
    `Restaurants : ${ok.length} OK, ${failed.length} en échec, ${skipped.length} ignoré(s) ; ${created} ${created > 1 ? "nouveaux avis" : "nouvel avis"}, ${updated} mis à jour.`,
  ];
  const { recent, older } = recentNegatives(results, nowMs);
  if (recent.length > 0) lines.push(...negativeLines(recent));
  if (older > 0) lines.push(`${older} avis négatif(s) plus ancien(s) ajouté(s) à l'historique.`);
  for (const f of failed) lines.push(`✗ ${f.store_id}: ${f.error}`);
  for (const s of skipped) lines.push(`– ${s.store_id}: ${(s.problems ?? []).join(", ") || "mode hors API (MANUAL ou SCRAPER)"}`);
  return { text: lines.join("\n"), ok: ok.length, failed: failed.length, skipped: skipped.length, notify: failed.length > 0 || recent.length > 0 };
}
