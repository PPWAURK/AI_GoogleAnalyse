// 把 Indeed 候选人名单页读到的申请人（indeed-list.jsonl）同步进 Lark「Candidats」：
//   - 已有同 Indeed 编号的记录 → 跳过
//   - 没有编号但姓名和已有记录相同 → 只给那条记录补上编号（不新建）
//   - 其余 → 新建一条（来源 Indeed，CV 链接指向候选人页，等待 CV 分析）
// 用法：node --env-file=.env scripts/indeed-sync.mjs <indeed-list.jsonl> [--dry-run] [--max N]
// 需要：LARK_APP_ID, LARK_APP_SECRET, LARK_RECRUIT_APP_TOKEN, LARK_RECRUIT_TABLE_IDS（第一个是一线表）
import { readFileSync } from "node:fs";

const API = "https://open.larksuite.com/open-apis";
const BATCH = 50;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAY_MS = 24 * 3600 * 1000;

export function normalizeName(s) {
  return String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const tokens = (s) => normalizeName(s).split(" ").filter((t) => t.length >= 2);

/** 姓名相同：词集合相等，或较短的一方（至少 2 个词）完全包含在另一方里。 */
export function sameName(a, b) {
  const ta = new Set(tokens(a));
  const tb = new Set(tokens(b));
  if (ta.size === 0 || tb.size === 0) return false;
  const [small, big] = ta.size <= tb.size ? [ta, tb] : [tb, ta];
  const subset = [...small].every((t) => big.has(t));
  if (!subset) return false;
  return small.size >= 2 || small.size === big.size;
}

const parisYmd = (ms) => {
  const [y, m, d] = new Date(ms).toLocaleDateString("fr-CA", { timeZone: "Europe/Paris" }).split("-").map(Number);
  return { y, m, d };
};
const noonParis = ({ y, m, d }) => Date.UTC(y, m - 1, d, 11, 0, 0);

/** 把名单页的「申请日期」原文（今天 / 昨天 / N days ago / Nov 20）转成毫秒时间戳（当天中午，巴黎时间）。 */
export function parseApplied(text, nowMs) {
  const t = String(text ?? "").trim();
  const today = parisYmd(nowMs);
  const base = noonParis(today);
  if (t === "今天") return base;
  if (t === "昨天") return base - DAY_MS;
  const rel = /^(\d+)\s+days?\s+ago$/i.exec(t);
  if (rel) return base - Number(rel[1]) * DAY_MS;
  const abs = /^([A-Za-z]{3})\s+(\d{1,2})$/.exec(t);
  if (abs) {
    const month = MONTHS.indexOf(abs[1].toLowerCase());
    if (month < 0) return undefined;
    let year = today.y;
    let ms = Date.UTC(year, month, Number(abs[2]), 11, 0, 0);
    if (ms > base + DAY_MS) {
      year -= 1;
      ms = Date.UTC(year, month, Number(abs[2]), 11, 0, 0);
    }
    return ms;
  }
  return undefined;
}

export function postalFromAddr(addr) {
  const s = String(addr ?? "");
  const five = /\b(\d{2})\s?(\d{3})\b/.exec(s);
  if (five) return five[1] + five[2];
  const paris = /\bParis\s+(\d{1,2})\b/i.exec(s);
  if (paris) return "750" + paris[1].padStart(2, "0");
  return undefined;
}

export function posteFromJob(job) {
  const j = String(job ?? "");
  if (/plongeur|cuisin/i.test(j)) return "Cuisine";
  if (/serveu/i.test(j)) return "Salle";
  return undefined;
}

export function buildFields(row, nowMs) {
  const fields = {
    "Nom et prénom": row.name,
    "Date de réception": parseApplied(row.applied, nowMs),
    Poste: posteFromJob(row.job),
    "Poste recherché": row.job || undefined,
    "Code postal": postalFromAddr(row.addr),
    "Sources de recrutement": "Indeed",
    CV: `https://employers.indeed.com/candidates/view?id=${row.id}`,
    "Résumé du candidat": "Candidature reçue via Indeed (liste des candidats). CV non analysé par l'IA : à consulter via le lien.",
    "Identifiant Indeed": row.id,
  };
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined && v !== ""));
}

// ---------- Lark ----------
const env = (k) => {
  const v = process.env[k];
  if (!v) throw new Error(`缺少环境变量 ${k}`);
  return v;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function client() {
  const auth = await fetch(`${API}/auth/v3/tenant_access_token/internal`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ app_id: env("LARK_APP_ID"), app_secret: env("LARK_APP_SECRET") }),
  }).then((r) => r.json());
  if (auth.code !== 0) throw new Error(`鉴权失败: ${auth.msg}`);
  const headers = { Authorization: `Bearer ${auth.tenant_access_token}`, "Content-Type": "application/json" };
  return async (method, path, body) => {
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      const res = await fetch(`${API}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
      const json = await res.json();
      if (json.code === 0) return json.data;
      if (attempt === 4 || !/frequency|limit|too many|not ready/i.test(String(json.msg))) {
        throw new Error(`${method} ${path} → ${json.code} ${json.msg}`);
      }
      await sleep(1500 * attempt);
    }
    return undefined;
  };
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

export function readList(path) {
  const byId = new Map();
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const row = JSON.parse(line);
    if (row && row.id && row.name) byId.set(row.id, row);
  }
  return [...byId.values()];
}

/** 纯函数：决定每个名单行是跳过、补编号还是新建。 */
export function planSync(rows, existing) {
  const knownIds = new Set(existing.map((e) => e.indeedId).filter(Boolean));
  const unlinked = existing.filter((e) => !e.indeedId);
  const claimed = new Set();
  const plan = { create: [], link: [], skip: 0 };
  for (const row of rows) {
    if (knownIds.has(row.id)) {
      plan.skip += 1;
      continue;
    }
    const match = unlinked.find((e) => !claimed.has(e.recordId) && sameName(e.name, row.name));
    if (match) {
      claimed.add(match.recordId);
      plan.link.push({ recordId: match.recordId, tableId: match.tableId, id: row.id });
    } else {
      plan.create.push(row);
    }
  }
  return plan;
}

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error("用法: indeed-sync.mjs <indeed-list.jsonl> [--dry-run] [--max N]");
  const dry = process.argv.includes("--dry-run");
  const maxArg = process.argv.indexOf("--max");
  const max = maxArg > 0 ? Number(process.argv[maxArg + 1]) : Infinity;
  const rows = readList(file);
  const call = await client();
  const app = env("LARK_RECRUIT_APP_TOKEN");
  const tables = env("LARK_RECRUIT_TABLE_IDS").split(",");
  const existing = [];
  for (const table of tables) {
    for (const r of await fetchAll(call, app, table)) {
      if (r.fields["Sources de recrutement"] !== "Indeed") continue;
      existing.push({
        recordId: r.record_id,
        tableId: table,
        name: String(r.fields["Nom et prénom"] ?? ""),
        indeedId: String(r.fields["Identifiant Indeed"] ?? "").trim(),
      });
    }
  }
  const plan = planSync(rows, existing);
  const create = plan.create.slice(0, max);
  console.log(JSON.stringify({ rows: rows.length, existingIndeed: existing.length, skip: plan.skip, link: plan.link.length, create: create.length, createdLater: plan.create.length - create.length, dryRun: dry }));
  if (dry) return;
  const now = Date.now();
  for (let i = 0; i < plan.link.length; i += BATCH) {
    const records = plan.link.slice(i, i + BATCH);
    const byTable = new Map();
    for (const r of records) byTable.set(r.tableId, [...(byTable.get(r.tableId) ?? []), r]);
    for (const [table, recs] of byTable) {
      await call("POST", `/bitable/v1/apps/${app}/tables/${table}/records/batch_update`, {
        records: recs.map((r) => ({ record_id: r.recordId, fields: { "Identifiant Indeed": r.id } })),
      });
      await sleep(400);
    }
  }
  for (let i = 0; i < create.length; i += BATCH) {
    const records = create.slice(i, i + BATCH).map((row) => ({ fields: buildFields(row, now) }));
    await call("POST", `/bitable/v1/apps/${app}/tables/${tables[0]}/records/batch_create`, { records });
    await sleep(500);
  }
  console.log("done");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
