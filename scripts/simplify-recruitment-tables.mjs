// 精简招聘表：把 11 个次要 AI 字段合并进「Analyse IA (détails)」一列，再删除这些列。
// 用法：node --env-file=.env scripts/simplify-recruitment-tables.mjs [--dry-run]
// 需要：LARK_APP_ID, LARK_APP_SECRET, LARK_RECRUIT_APP_TOKEN, LARK_RECRUIT_TABLE_IDS（逗号分隔）
const API = "https://open.larksuite.com/open-apis";
const DETAILS = "Analyse IA (détails)";
const BATCH = 50;
const PAUSE_MS = 400;

/** 合并进详情列、随后删除的字段，按详情里的显示顺序排列。 */
export const MERGED_FIELDS = [
  "Niveau de correspondance",
  "Type de contrat",
  "Disponibilité",
  "Expérience professionnelle",
  "Expérience en restauration",
  "Points forts",
  "Points à confirmer",
  "Points d'attention",
  "Prochaines étapes",
  "Questions d'entretien",
];
const DROPPED_ONLY = ["Localisation"];
const SHOW_AFTER_VIEW_HIDE = [
  "Poste recherché",
  "Score de correspondance IA",
  "Recommandation IA",
  "Résumé du candidat",
  DETAILS,
  "Identifiant du message Gmail",
];

export function composeDetails(fields) {
  return MERGED_FIELDS.map((label) => [label, String(fields[label] ?? "").trim()])
    .filter(([, value]) => value !== "")
    .map(([label, value]) => `${label} :\n${value}`)
    .join("\n\n");
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const env = (k) => {
  if (!process.env[k]) throw new Error(`缺少环境变量 ${k}`);
  return process.env[k];
};

async function client() {
  const res = await fetch(`${API}/auth/v3/tenant_access_token/internal`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ app_id: env("LARK_APP_ID"), app_secret: env("LARK_APP_SECRET") }),
  });
  const auth = await res.json();
  if (auth.code !== 0) throw new Error(`鉴权失败: ${auth.msg}`);
  const headers = { Authorization: `Bearer ${auth.tenant_access_token}`, "Content-Type": "application/json" };
  return async (method, path, body) => {
    const r = await fetch(`${API}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const json = await r.json();
    if (json.code !== 0) throw new Error(`${method} ${path} → ${json.code} ${json.msg}`);
    return json.data;
  };
}

async function fetchAll(call, base) {
  const items = [];
  let token = "";
  do {
    const data = await call("GET", `${base}/records?page_size=100${token ? `&page_token=${token}` : ""}`);
    items.push(...data.items);
    token = data.has_more ? data.page_token : "";
  } while (token);
  return items;
}

async function simplify(call, app, table, dryRun) {
  const base = `/bitable/v1/apps/${app}/tables/${table}`;
  const { items: fields } = await call("GET", `${base}/fields?page_size=100`);
  const byName = new Map(fields.map((f) => [f.field_name, f]));
  if (!byName.has(DETAILS)) {
    if (!dryRun) await call("POST", `${base}/fields`, { field_name: DETAILS, type: 1 });
  }
  const records = await fetchAll(call, base);
  const updates = records
    .map((r) => ({ record_id: r.record_id, details: composeDetails(r.fields) }))
    .filter((u) => u.details !== "");
  console.log(`${table}: ${records.length} 条记录，其中 ${updates.length} 条有 AI 明细需要合并`);
  if (dryRun) return;

  for (let i = 0; i < updates.length; i += BATCH) {
    const chunk = updates.slice(i, i + BATCH).map((u) => ({ record_id: u.record_id, fields: { [DETAILS]: u.details } }));
    await call("POST", `${base}/records/batch_update`, { records: chunk });
    await sleep(PAUSE_MS);
  }

  // 校验：合并列写入数量与预期一致后才删除原列
  const after = await fetchAll(call, base);
  const written = after.filter((r) => String(r.fields[DETAILS] ?? "").trim() !== "").length;
  if (written !== updates.length) throw new Error(`${table}: 合并校验失败（期望 ${updates.length}，实际 ${written}），未删除任何列`);

  for (const name of [...MERGED_FIELDS, ...DROPPED_ONLY]) {
    const f = byName.get(name);
    if (f) await call("DELETE", `${base}/fields/${f.field_id}`);
    await sleep(PAUSE_MS);
  }

  const { items: now } = await call("GET", `${base}/fields?page_size=100`);
  const keep = new Set(SHOW_AFTER_VIEW_HIDE);
  const aiIds = now.filter((f) => keep.has(f.field_name)).map((f) => f.field_id);
  const { items: views } = await call("GET", `${base}/views`);
  const suivi = views.find((v) => v.view_name === "Suivi (Excel)");
  if (suivi) await call("PATCH", `${base}/views/${suivi.view_id}`, { property: { hidden_fields: aiIds } });
  console.log(`${table}: 完成，现有 ${now.length} 列`);
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const call = await client();
  const app = env("LARK_RECRUIT_APP_TOKEN");
  for (const table of env("LARK_RECRUIT_TABLE_IDS").split(",")) await simplify(call, app, table.trim(), dryRun);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
