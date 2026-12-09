// 给招聘表加「Priorité IA」彩色单选（按 AI 分数分三档），并回填已有记录。
// 用法：node --env-file=.env scripts/add-priority-field.mjs [--dry-run]
// 需要：LARK_APP_ID, LARK_APP_SECRET, LARK_RECRUIT_APP_TOKEN, LARK_RECRUIT_TABLE_IDS（逗号分隔）
const API = "https://open.larksuite.com/open-apis";
export const FIELD = "Priorité IA";
export const HIGH_MIN = 75;
export const MID_MIN = 50;

// Lark 标签色：5 档色阶 × 11 色相，浅色档 id 0–10 依次为 红/橙/黄/黄绿/绿/青/蓝/靛蓝/粉/紫/灰
export const LEVELS = [
  { name: "Contacter", color: 4 },
  { name: "À considérer", color: 2 },
  { name: "Peu prioritaire", color: 0 },
];

export function priorityFor(score) {
  const n = typeof score === "number" ? score : Number.parseFloat(String(score ?? ""));
  if (Number.isNaN(n)) return undefined;
  if (n >= HIGH_MIN) return LEVELS[0].name;
  if (n >= MID_MIN) return LEVELS[1].name;
  return LEVELS[2].name;
}

const env = (k) => {
  if (!process.env[k]) throw new Error(`缺少环境变量 ${k}`);
  return process.env[k];
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

async function run(call, app, table, dryRun) {
  const base = `/bitable/v1/apps/${app}/tables/${table}`;
  const { items: fields } = await call("GET", `${base}/fields?page_size=100`);
  if (!fields.some((f) => f.field_name === FIELD) && !dryRun) {
    await call("POST", `${base}/fields`, {
      field_name: FIELD,
      type: 3,
      property: { options: LEVELS.map(({ name, color }) => ({ name, color })) },
    });
  }
  const records = await fetchAll(call, base);
  const updates = records
    .map((r) => ({ record_id: r.record_id, level: priorityFor(r.fields["Score de correspondance IA"]) }))
    .filter((u) => u.level !== undefined);
  console.log(`${table}: ${records.length} 条记录，${updates.length} 条有分数可回填`);
  if (dryRun) return;
  for (let i = 0; i < updates.length; i += 50) {
    const chunk = updates.slice(i, i + 50).map((u) => ({ record_id: u.record_id, fields: { [FIELD]: u.level } }));
    await call("POST", `${base}/records/batch_update`, { records: chunk });
    await sleep(400);
  }
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const call = await client();
  for (const t of env("LARK_RECRUIT_TABLE_IDS").split(",")) await run(call, env("LARK_RECRUIT_APP_TOKEN"), t.trim(), dryRun);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
