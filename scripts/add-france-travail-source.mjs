// 给两张招聘表的「Sources de recrutement」下拉加上「France Travail」选项（保留已有选项），
// 并把已入库的 France Travail 候选人（Gmail 邮件来自 francetravail.fr）的来源改过去。
// 用法：node --env-file=.env scripts/add-france-travail-source.mjs [--ids id1,id2,...]
// 需要：LARK_APP_ID, LARK_APP_SECRET, LARK_RECRUIT_APP_TOKEN, LARK_RECRUIT_TABLE_IDS
const API = "https://open.larksuite.com/open-apis";
const OPTION = "France Travail";
const FIELD = "Sources de recrutement";

const env = (k) => {
  const v = process.env[k];
  if (!v) throw new Error(`缺少环境变量 ${k}`);
  return v;
};

export function withOption(options, name) {
  return options.some((o) => o.name === name) ? options : [...options, { name }];
}

async function main() {
  const auth = await fetch(`${API}/auth/v3/tenant_access_token/internal`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ app_id: env("LARK_APP_ID"), app_secret: env("LARK_APP_SECRET") }),
  }).then((r) => r.json());
  const headers = { Authorization: `Bearer ${auth.tenant_access_token}`, "Content-Type": "application/json" };
  const call = async (method, path, body) => {
    const res = await fetch(`${API}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const json = await res.json();
    if (json.code !== 0) throw new Error(`${method} ${path} → ${json.code} ${json.msg}`);
    return json.data;
  };
  const app = env("LARK_RECRUIT_APP_TOKEN");
  const idsArg = process.argv.indexOf("--ids");
  const ids = new Set(idsArg > 0 ? process.argv[idsArg + 1].split(",") : []);

  for (const table of env("LARK_RECRUIT_TABLE_IDS").split(",")) {
    const { items } = await call("GET", `/bitable/v1/apps/${app}/tables/${table}/fields?page_size=100`);
    const field = items.find((f) => f.field_name === FIELD);
    const options = field.property?.options ?? [];
    const next = withOption(options, OPTION);
    if (next !== options) {
      await call("PUT", `/bitable/v1/apps/${app}/tables/${table}/fields/${field.field_id}`, {
        field_name: FIELD,
        type: 3,
        property: { options: next },
      });
      console.log(`${table}: 已添加选项 ${OPTION}`);
    }
    if (ids.size === 0) continue;
    let pageToken = "";
    const updates = [];
    do {
      const q = `page_size=100${pageToken ? `&page_token=${pageToken}` : ""}`;
      const data = await call("GET", `/bitable/v1/apps/${app}/tables/${table}/records?${q}`);
      for (const r of data.items) {
        if (ids.has(r.fields["Identifiant du message Gmail"])) {
          updates.push({ record_id: r.record_id, fields: { [FIELD]: OPTION } });
        }
      }
      pageToken = data.has_more ? data.page_token : "";
    } while (pageToken);
    if (updates.length) {
      await call("POST", `/bitable/v1/apps/${app}/tables/${table}/records/batch_update`, { records: updates });
    }
    console.log(`${table}: 更新来源 ${updates.length} 条`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
