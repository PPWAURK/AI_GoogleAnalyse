// 给招聘表加「Parle chinois」单选列：Oui / Non mentionné（Indeed 无 CV 的记录留空）。
// 判断依据只看材料本身：AI 从 CV 读到的中文语言信息，或 CV/邮件正文含汉字；绝不按姓名推断。
// 用法：node --env-file=.env scripts/add-chinese-field.mjs
const API = "https://open.larksuite.com/open-apis";
export const FIELD = "Parle chinois";
export const YES = "Oui";
export const NO = "Non mentionné";
const CJK = /[一-鿿]/;

/** chineseField: AI 的 chinese 字段；texts: CV 文本、邮件正文等。 */
export function chineseFlag(chineseField, texts = []) {
  const mention = String(chineseField ?? "").trim();
  const mentioned = mention !== "" && !/non renseign/i.test(mention);
  const hasHan = texts.some((t) => CJK.test(String(t ?? "")));
  return mentioned || hasHan ? YES : NO;
}

const env = (k) => {
  if (!process.env[k]) throw new Error(`缺少环境变量 ${k}`);
  return process.env[k];
};

async function main() {
  const auth = await (
    await fetch(`${API}/auth/v3/tenant_access_token/internal`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ app_id: env("LARK_APP_ID"), app_secret: env("LARK_APP_SECRET") }),
    })
  ).json();
  if (auth.code !== 0) throw new Error(`鉴权失败: ${auth.msg}`);
  const headers = { Authorization: `Bearer ${auth.tenant_access_token}`, "Content-Type": "application/json" };
  for (const table of env("LARK_RECRUIT_TABLE_IDS").split(",")) {
    const base = `${API}/bitable/v1/apps/${env("LARK_RECRUIT_APP_TOKEN")}/tables/${table.trim()}`;
    const list = await (await fetch(`${base}/fields?page_size=100`, { headers })).json();
    if (list.data.items.some((f) => f.field_name === FIELD)) {
      console.log(`${table}: 已存在，跳过`);
      continue;
    }
    const res = await (
      await fetch(`${base}/fields`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          field_name: FIELD,
          type: 3,
          property: { options: [{ name: YES, color: 6 }, { name: NO, color: 10 }] },
        }),
      })
    ).json();
    if (res.code !== 0) throw new Error(`${table}: ${res.code} ${res.msg}`);
    console.log(`${table}: 已新增「${FIELD}」`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
