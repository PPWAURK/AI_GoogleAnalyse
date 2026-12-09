// 把 P1 表（每月 25 日手工记录的评论总数和星级）转成 Snapshots 表的历史快照。
import { parisLocalToUtcMs } from "./time.js";

const MONTHS = { janvier: 1, fevrier: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, aout: 8, septembre: 9, octobre: 10, novembre: 11, decembre: 12 };

// P1 表里的门店名（小写、去重音）→ store_id
const STORE_IDS = {
  csm: "ZHAO-001", gb: "ZHAO-002", louvre: "ZHAO-003", opera: "ZHAO-004", montparnasse: "ZHAO-005",
  menilmontant: "ZHAO-006", sgdp: "ZHAO-007", boulogne: "ZHAO-008", bastille: "ZHAO-009",
  "st boniface": "ZHAO-010", batignolle: "ZHAO-011", batignolles: "ZHAO-011", levallois: "ZHAO-012", "parly 2": "ZHAO-013",
};

const SNAPSHOT_DAY = 25;
const SNAPSHOT_HOUR = 12;
const SOURCE = "MANUAL";
const CAPTURED_BY = "P1 sheet import";

const normalize = (s) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

/** 支持引号和引号内逗号的最小 CSV 解析。 */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length > 0) { row.push(cell); rows.push(row); }
  return rows;
}

const toNumber = (s) => {
  const n = Number(String(s ?? "").trim());
  return String(s ?? "").trim() === "" || !Number.isFinite(n) ? null : n;
};
const toRating = (s) => toNumber(String(s ?? "").replace(",", "."));

/** 括号（含全角、左右括号混用）表示负数：（11）、(13） → -11、-13。 */
function toSigned(s) {
  const text = String(s ?? "").trim();
  const paren = text.match(/^[（(]\s*(\d+)\s*[）)]$/);
  return paren ? -Number(paren[1]) : toNumber(text);
}

/** 解析 P1 的每个门店区块，只保留有评论总数的月份。 */
export function parseP1Sheet(text) {
  const rows = parseCsv(text);
  const entries = [];
  let block = null;
  const flush = () => {
    if (!block) return;
    for (const [month, total] of Object.entries(block.total)) {
      if (total === null) continue;
      entries.push({ store: block.store, month: Number(month), total, rating: block.rating[month] ?? null, augmentation: block.augmentation[month] ?? null });
    }
    block = null;
  };
  for (const row of rows) {
    // 「google note」行也以 NOTE 结尾，所以还要求第二列是月份名才算区块标题
    const header = String(row[0] ?? "").match(/^(.*?)\s+NOTE\s*$/i);
    if (header && MONTHS[normalize(String(row[1] ?? ""))]) {
      flush();
      const months = row.slice(1).map((m) => MONTHS[normalize(m)] ?? null);
      block = { store: normalize(header[1]), months, rating: {}, total: {}, augmentation: {} };
      continue;
    }
    if (!block) continue;
    const label = normalize(String(row[0] ?? ""));
    const target = { "google note": ["rating", toRating], quantite: ["total", toNumber], augmentation: ["augmentation", toSigned] }[label];
    if (!target) continue;
    block.months.forEach((month, i) => { if (month) block[target[0]][month] = target[1](row[i + 1]); });
  }
  flush();
  return entries;
}

/** entries → Snapshots 行；增长与总数变化对不上的月份标记 NEED_REVIEW。 */
export function buildSnapshotRows(entries, year) {
  const warnings = [];
  const byStore = new Map();
  for (const e of entries) byStore.set(e.store, [...(byStore.get(e.store) ?? []), e]);
  const rows = [];
  for (const [store, list] of byStore) {
    const storeId = STORE_IDS[store];
    if (!storeId) throw new Error(`Unknown store name "${store}" in the P1 sheet`);
    const sorted = [...list].sort((a, b) => a.month - b.month);
    sorted.forEach((e, i) => {
      const prev = sorted[i - 1];
      const hasPrev = prev && prev.month === e.month - 1;
      const mismatch = hasPrev && e.augmentation !== null && e.total - prev.total !== e.augmentation;
      if (mismatch) warnings.push(`${storeId} (${store}) ${e.month} 月：总数变化 ${e.total - prev.total}，表里的增长是 ${e.augmentation}`);
      const mm = String(e.month).padStart(2, "0");
      rows.push({
        snapshot_key: `${storeId}:${year}-${mm}-${SNAPSHOT_DAY}`,
        store_id: storeId,
        observed_date: parisLocalToUtcMs(year, e.month, SNAPSHOT_DAY, SNAPSHOT_HOUR),
        review_total: e.total,
        ...(e.rating !== null ? { average_rating: e.rating } : {}),
        source: SOURCE,
        captured_by: CAPTURED_BY,
        capture_status: mismatch ? "NEED_REVIEW" : "OK",
      });
    });
  }
  return { rows, warnings };
}

/** client 需提供 upsertByKey(tableId, keyField, fields)。 */
export async function importSnapshots(client, tableId, rows) {
  const out = { created: 0, updated: 0 };
  for (const row of rows) out[await client.upsertByKey(tableId, "snapshot_key", row)] += 1;
  return out;
}
