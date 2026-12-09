// 补全招聘表里仍为空的单元格（不编造数据）：
//   Mail / Téléphone / Code postal → 「Non renseigné」（能从已有信息推出时用推出值）
//   Poste（一线表）→ Salle（和 AI 不确定时的默认一致）
//   METRO → 按邮编估算最近交通（标注 estimation），无邮编则「Non renseigné」
//   Parle chinois → 「Non mentionné」；Recommandation IA → 「Informations complémentaires nécessaires」
//   Analyse IA (détails) → 说明无法分析。Score / Priorité IA 无分析时保持为空（不填假分数）。
// 用法：node --env-file=.env scripts/fill-recruitment-gaps.mjs [--dry-run]
// 需要：LARK_APP_ID, LARK_APP_SECRET, LARK_RECRUIT_APP_TOKEN, LARK_RECRUIT_TABLE_IDS（逗号分隔，第一个是一线表）
const API = "https://open.larksuite.com/open-apis";
export const NR = "Non renseigné";

/** 邮编 → 最近交通估算（各区/城市取一个中心站）。 */
export const POSTAL_TRANSPORT = {
  "75011": "M9 Voltaire (estimation)",
  "75012": "M1 Gare de Lyon (estimation)",
  "75013": "M7 Place d'Italie (estimation)",
  "91000": "RER D Évry-Courcouronnes (estimation)",
  "92700": "Transilien J Colombes (estimation)",
  "93120": "M7 La Courneuve – 8 Mai 1945 (estimation)",
  "93130": "RER E Noisy-le-Sec (estimation)",
  "94100": "RER A Saint-Maur – Créteil (estimation)",
  "94250": "RER B Gentilly (estimation)",
  "94600": "RER C Choisy-le-Roi (estimation)",
};

const CITY_POSTAL = [[/[ÉE]vry[- ]Courcouronnes/i, "91000"]];

export function transportFor(postal) {
  const code = String(postal ?? "").trim();
  if (POSTAL_TRANSPORT[code]) return POSTAL_TRANSPORT[code];
  if (/^75\d{3}$/.test(code)) return `Paris ${code} (estimation : station centrale à préciser)`;
  return NR;
}

export function postalFromText(text) {
  const t = String(text ?? "");
  for (const [re, code] of CITY_POSTAL) if (re.test(t)) return code;
  return undefined;
}

const blank = (v) => v === undefined || v === null || String(v).trim() === "";

/** 只返回需要补的字段；已有值一律不动。 */
export function gapFill(fields, { isMainTable }) {
  const out = {};
  if (blank(fields["Mail"])) out["Mail"] = NR;
  if (blank(fields["Téléphone"])) out["Téléphone"] = NR;
  const postal = blank(fields["Code postal"])
    ? postalFromText(fields["Analyse IA (détails)"]) ?? undefined
    : String(fields["Code postal"]).trim();
  if (blank(fields["Code postal"])) out["Code postal"] = postal ?? NR;
  if (blank(fields["Poste"])) out["Poste"] = isMainTable ? "Salle" : NR;
  if (blank(fields["METRO (transport commun)"])) out["METRO (transport commun)"] = transportFor(postal);
  if (blank(fields["Parle chinois"])) out["Parle chinois"] = "Non mentionné";
  if (blank(fields["Recommandation IA"])) out["Recommandation IA"] = "Informations complémentaires nécessaires";
  if (blank(fields["Analyse IA (détails)"]))
    out["Analyse IA (détails)"] = "CV non disponible : aucune analyse possible (lien CV absent ou CV illisible).";
  return out;
}

const env = (k) => {
  if (!process.env[k]) throw new Error(`缺少环境变量 ${k}`);
  return process.env[k];
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const auth = await (
    await fetch(`${API}/auth/v3/tenant_access_token/internal`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ app_id: env("LARK_APP_ID"), app_secret: env("LARK_APP_SECRET") }),
    })
  ).json();
  const headers = { Authorization: `Bearer ${auth.tenant_access_token}`, "Content-Type": "application/json" };
  const app = env("LARK_RECRUIT_APP_TOKEN");
  const tables = env("LARK_RECRUIT_TABLE_IDS").split(",").map((s) => s.trim());
  for (const [idx, table] of tables.entries()) {
    const base = `${API}/bitable/v1/apps/${app}/tables/${table}`;
    const items = [];
    let token = "";
    do {
      const r = await (await fetch(`${base}/records?page_size=100${token ? `&page_token=${token}` : ""}`, { headers })).json();
      items.push(...r.data.items);
      token = r.data.has_more ? r.data.page_token : "";
    } while (token);
    const updates = items
      .map((r) => ({ record_id: r.record_id, fields: gapFill(r.fields, { isMainTable: idx === 0 }) }))
      .filter((u) => Object.keys(u.fields).length > 0);
    console.log(`${table}: ${items.length} 条记录，${updates.length} 条需要补`);
    if (dryRun) continue;
    for (let i = 0; i < updates.length; i += 50) {
      const res = await (
        await fetch(`${base}/records/batch_update`, { method: "POST", headers, body: JSON.stringify({ records: updates.slice(i, i + 50) }) })
      ).json();
      if (res.code !== 0) throw new Error(`${table}: ${res.code} ${res.msg}`);
      await sleep(400);
    }
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
