// 招聘 Lark Base：按 Suivi_recrutement.xlsx 的列顺序新建两张表，并迁移旧表数据。
//   Candidats                    一线门店岗位（Salle / Cuisine）
//   Candidats hors restaurant    一线门店以外的岗位（IT、营销、财务、人事、总部…）
// 用法：node --env-file=.env scripts/setup-recruitment-tables.mjs [--dry-run] [--backup-dir <dir>]
// 需要：LARK_APP_ID, LARK_APP_SECRET, LARK_RECRUIT_APP_TOKEN, LARK_RECRUIT_OLD_TABLE_ID,
//       LARK_APP_TOKEN + LARK_STORES_TABLE_ID（门店名单，用于下拉选项）
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { shortStoreName } from "../src/lib/store-name.js";

const API = "https://open.larksuite.com/open-apis";
const FRONT_TABLE = "Candidats";
const OTHER_TABLE = "Candidats hors restaurant";
const OLD_TABLE_NEW_NAME = "Ancienne table (à supprimer)";
const BATCH_SIZE = 50;
const PAUSE_MS = 400;

const STATUS_BASE = [
  "Nouveau candidat",
  "CV à récupérer",
  "En attente",
  "Vivier (réserve)",
  "Refusé",
  "Désistement du candidat",
  "Absent à l'entretien",
];
const SOURCES = ["E-mail (PDF)", "Indeed", "Autre"];
const HIRED = "Embauché";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const backupDir = args.includes("--backup-dir") ? args[args.indexOf("--backup-dir") + 1] : null;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const env = (k) => {
  const v = process.env[k];
  if (!v) throw new Error(`缺少环境变量 ${k}`);
  return v;
};

async function getToken() {
  const res = await fetch(`${API}/auth/v3/tenant_access_token/internal`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ app_id: env("LARK_APP_ID"), app_secret: env("LARK_APP_SECRET") }),
  });
  const json = await res.json();
  if (json.code !== 0) throw new Error(`鉴权失败: ${json.msg}`);
  return json.tenant_access_token;
}

function client(token) {
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  return async function call(method, path, body) {
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const res = await fetch(`${API}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const json = await res.json();
      if (json.code === 0) return json.data;
      const throttled = /frequency|limit|too many/i.test(String(json.msg));
      if (!throttled || attempt === 5) throw new Error(`${method} ${path} → ${json.code} ${json.msg}`);
      await sleep(2000 * attempt);
    }
    return undefined;
  };
}

// ---------- 表结构 ----------
const text = (field_name) => ({ field_name, type: 1 });
const select = (field_name, names) => ({
  field_name,
  type: 3,
  property: { options: names.map((name) => ({ name })) },
});
const date = (field_name) => ({ field_name, type: 5, property: { date_formatter: "dd/MM/yyyy" } });
const number = (field_name) => ({ field_name, type: 2, property: { formatter: "0" } });

const AI_FIELD_NAMES = [
  "Poste recherché",
  "Localisation",
  "Type de contrat",
  "Expérience professionnelle",
  "Expérience en restauration",
  "Disponibilité",
  "Score de correspondance IA",
  "Niveau de correspondance",
  "Recommandation IA",
  "Résumé du candidat",
  "Points forts",
  "Points à confirmer",
  "Points d'attention",
  "Prochaines étapes",
  "Questions d'entretien",
  "Identifiant du message Gmail",
];

/** 前 17 列与 Excel 一致（主键列 Nom et prénom 必须排第一），后面是 AI 分析字段。 */
export function buildFields({ frontLine, restaurants }) {
  const statuses = frontLine
    ? [...STATUS_BASE, ...restaurants.map((r) => `${HIRED} – ${r}`)]
    : [...STATUS_BASE, HIRED];
  const excelColumns = [
    text("Nom et prénom"),
    date("Date de réception"),
    text("Mail"),
    text("Téléphone"),
    frontLine ? select("Poste", ["Cuisine", "Salle"]) : text("Poste"),
    text("Code postal"),
    text("METRO (transport commun)"),
    select("Sources de recrutement", SOURCES),
    text("CV"),
    number("Note"),
    select("Restaurant de l'entretien", restaurants),
    text("Responsable de l'entretien"),
    date("Date de l'entretien"),
    select("Statut", statuses),
    select("Restaurant l'embauche", restaurants),
    date("Date de l'embauche"),
    text("Remarques"),
  ];
  const aiColumns = AI_FIELD_NAMES.map((name) =>
    name === "Score de correspondance IA" ? number(name) : text(name),
  );
  return [...excelColumns, ...aiColumns];
}

// ---------- 迁移 ----------
const NON_FRONT_LINE = /(gestion de projet|ressources humaines|\brh\b|marketing|comptab|financ|informatique|d[ée]veloppeur|administrati|juridique|communication|community)/i;
const CUISINE = /(cuisin|plonge|commis|wok|sushi|pizza|grill|chef de partie)/i;
const SALLE = /(serveu|salle|caissi|[ée]quipier|runner|barman|barista|h[ôo]te)/i;

export function classifyPosition(title) {
  const t = String(title ?? "");
  if (NON_FRONT_LINE.test(t)) return { table: "other", poste: t };
  const c = CUISINE.test(t);
  const s = SALLE.test(t);
  if (c && !s) return { table: "front", poste: "Cuisine" };
  if (s && !c) return { table: "front", poste: "Salle" };
  return { table: "front", poste: "" };
}

const toMillis = (iso) => {
  const ms = Date.parse(String(iso ?? ""));
  return Number.isNaN(ms) ? undefined : ms;
};

const toNumber = (v) => {
  const n = typeof v === "number" ? v : Number.parseFloat(String(v ?? ""));
  return Number.isNaN(n) ? undefined : n;
};

const postalCode = (loc) => (String(loc ?? "").match(/\b\d{5}\b/) || [])[0];

const STATUS_FIX = { "新候选人": "Nouveau candidat" };
const SAME_NAME = AI_FIELD_NAMES.filter((n) => n !== "Poste recherché");

export function migrateRecord(old) {
  const f = old.fields;
  const position = f["Poste recherché"];
  const { table, poste } = classifyPosition(position);
  const out = {
    "Nom et prénom": f["Nom du candidat"],
    "Date de réception": toMillis(f["Date de réception"]),
    Mail: f["Email"],
    Téléphone: f["Téléphone"],
    Poste: poste || undefined,
    "Code postal": postalCode(f["Localisation"]),
    "Sources de recrutement": f["Source"] || "E-mail (PDF)",
    CV: f["Lien du CV"],
    Statut: STATUS_FIX[f["Statut du recrutement"]] ?? f["Statut du recrutement"],
    "Poste recherché": position,
  };
  for (const name of SAME_NAME) out[name] = f[name];
  out["Score de correspondance IA"] = toNumber(f["Score de correspondance IA"]);
  const fields = Object.fromEntries(
    Object.entries(out).filter(([, v]) => v !== undefined && v !== null && v !== ""),
  );
  return { table, fields };
}

async function fetchAll(call, app, table) {
  const items = [];
  let pageToken = "";
  do {
    const q = `page_size=100${pageToken ? `&page_token=${pageToken}` : ""}`;
    const data = await call("GET", `/bitable/v1/apps/${app}/tables/${table}/records?${q}`);
    items.push(...data.items);
    pageToken = data.has_more ? data.page_token : "";
  } while (pageToken);
  return items;
}

async function insert(call, app, table, rows) {
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const records = rows.slice(i, i + BATCH_SIZE).map((fields) => ({ fields }));
    await call("POST", `/bitable/v1/apps/${app}/tables/${table}/records/batch_create`, { records });
    await sleep(PAUSE_MS);
  }
}

/** 可重复运行：同名表已存在就复用（existing=true 时不再建视图/不再重复插入）。 */
async function ensureTable(call, app, name, fields) {
  const { items } = await call("GET", `/bitable/v1/apps/${app}/tables?page_size=100`);
  const found = items.find((t) => t.name === name);
  if (found) return { id: found.table_id, existing: true };
  return { id: await createTable(call, app, name, fields), existing: false };
}

async function createTable(call, app, name, fields) {
  const data = await call("POST", `/bitable/v1/apps/${app}/tables`, {
    table: { name, default_view_name: "Tous les champs", fields },
  });
  return data.table_id;
}

/** 只显示 Excel 的 17 列的视图（AI 字段隐藏）。 */
async function createSuiviView(call, app, table) {
  const view = await call("POST", `/bitable/v1/apps/${app}/tables/${table}/views`, {
    view_name: "Suivi (Excel)",
    view_type: "grid",
  });
  const fields = await call("GET", `/bitable/v1/apps/${app}/tables/${table}/fields?page_size=100`);
  const hidden = fields.items.filter((f) => AI_FIELD_NAMES.includes(f.field_name)).map((f) => f.field_id);
  await call("PATCH", `/bitable/v1/apps/${app}/tables/${table}/views/${view.view.view_id}`, {
    property: { hidden_fields: hidden },
  });
}

async function loadRestaurants(call) {
  const app = env("LARK_APP_TOKEN");
  const table = env("LARK_STORES_TABLE_ID");
  const stores = await fetchAll(call, app, table);
  return stores.map((s) => shortStoreName(s.fields)).sort((a, b) => a.localeCompare(b, "fr"));
}

async function main() {
  const call = client(await getToken());
  const app = env("LARK_RECRUIT_APP_TOKEN");
  const oldTable = env("LARK_RECRUIT_OLD_TABLE_ID");

  const restaurants = await loadRestaurants(call);
  const oldRecords = await fetchAll(call, app, oldTable);
  if (backupDir) {
    mkdirSync(backupDir, { recursive: true });
    writeFileSync(join(backupDir, "candidats-old-backup.json"), JSON.stringify(oldRecords, null, 2));
  }

  const migrated = oldRecords.map(migrateRecord);
  const front = migrated.filter((m) => m.table === "front").map((m) => m.fields);
  const other = migrated.filter((m) => m.table === "other").map((m) => m.fields);
  console.log(`门店 ${restaurants.length} 家；旧记录 ${oldRecords.length} → 一线 ${front.length} / 非一线 ${other.length}`);
  if (dryRun) return;

  const frontT = await ensureTable(call, app, FRONT_TABLE, buildFields({ frontLine: true, restaurants }));
  const otherT = await ensureTable(call, app, OTHER_TABLE, buildFields({ frontLine: false, restaurants }));
  const frontId = frontT.id;
  const otherId = otherT.id;
  for (const [t, rows] of [[frontT, front], [otherT, other]]) {
    const filled = (await call("GET", `/bitable/v1/apps/${app}/tables/${t.id}/records?page_size=1`)).total;
    if (filled > 0) throw new Error(`表 ${t.id} 已有 ${filled} 条记录，为避免重复迁移已中止`);
    if (!t.existing) await createSuiviView(call, app, t.id);
    await insert(call, app, t.id, rows);
  }
  await call("PATCH", `/bitable/v1/apps/${app}/tables/${oldTable}`, { name: OLD_TABLE_NEW_NAME });
  console.log(`新表 Candidats = ${frontId}`);
  console.log(`新表 Candidats hors restaurant = ${otherId}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
