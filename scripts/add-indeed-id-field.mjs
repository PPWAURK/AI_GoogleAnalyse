// 给两张招聘表加文本列「Identifiant Indeed」（Indeed 候选人编号，用于名单同步的精确去重）。可重复运行。
// 用法：node --env-file=.env scripts/add-indeed-id-field.mjs
const API = "https://open.larksuite.com/open-apis";
const FIELD = "Identifiant Indeed";
const env = (k) => {
  const v = process.env[k];
  if (!v) throw new Error(`缺少环境变量 ${k}`);
  return v;
};

async function main() {
  const auth = await fetch(`${API}/auth/v3/tenant_access_token/internal`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ app_id: env("LARK_APP_ID"), app_secret: env("LARK_APP_SECRET") }),
  }).then((r) => r.json());
  const headers = { Authorization: `Bearer ${auth.tenant_access_token}`, "Content-Type": "application/json" };
  const app = env("LARK_RECRUIT_APP_TOKEN");
  for (const table of env("LARK_RECRUIT_TABLE_IDS").split(",")) {
    const list = await fetch(`${API}/bitable/v1/apps/${app}/tables/${table}/fields?page_size=100`, { headers }).then((r) => r.json());
    if (list.data.items.some((f) => f.field_name === FIELD)) {
      console.log(`${table}: 已存在`);
      continue;
    }
    const res = await fetch(`${API}/bitable/v1/apps/${app}/tables/${table}/fields`, {
      method: "POST",
      headers,
      body: JSON.stringify({ field_name: FIELD, type: 1 }),
    }).then((r) => r.json());
    console.log(`${table}: ${res.code} ${res.msg}`);
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
