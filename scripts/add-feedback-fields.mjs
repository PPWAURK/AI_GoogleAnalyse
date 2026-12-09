// 给 Review_Records 建审核员反馈字段：reviewer_categories（6 个选项的多选）和 feedback_note（文本）。可重复运行，缺什么补什么。
//   npm run add:feedback-fields
import { CATEGORIES } from "../src/nodes/ai-classify.js";

const env = (name) => {
  const value = process.env[name];
  if (!value || value.includes("xxxx")) throw new Error(`请在 .env 里填写 ${name}`);
  return value;
};

async function main() {
  const apiBase = process.env.LARK_API_BASE || "https://open.larksuite.com";
  const auth = await (await fetch(`${apiBase}/open-apis/auth/v3/tenant_access_token/internal`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ app_id: env("LARK_APP_ID"), app_secret: env("LARK_APP_SECRET") }),
  })).json();
  if (auth.code !== 0) throw new Error(`Lark ${auth.code}: ${auth.msg}`);
  const headers = { Authorization: `Bearer ${auth.tenant_access_token}`, "Content-Type": "application/json" };
  const url = `${apiBase}/open-apis/bitable/v1/apps/${env("LARK_APP_TOKEN")}/tables/${env("LARK_REVIEWS_TABLE_ID")}/fields`;
  const call = async (method, path, body) => {
    const res = await (await fetch(`${url}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })).json();
    if (res.code !== 0) throw new Error(`Lark ${method} fields${path} -> ${res.code}: ${res.msg}`);
    return res.data;
  };
  const have = new Set((await call("GET", "?page_size=100")).items.map((f) => f.field_name));
  const wanted = [
    { field_name: "reviewer_categories", type: 4, property: { options: CATEGORIES.map((name) => ({ name })) } },
    { field_name: "feedback_note", type: 1 },
  ];
  for (const field of wanted) {
    if (have.has(field.field_name)) { console.log(`${field.field_name} 已存在，跳过。`); continue; }
    await call("POST", "", field);
    console.log(`已新建字段 ${field.field_name}。`);
  }
}

main().catch((err) => { console.error(`\n失败：${err.message}`); process.exitCode = 1; });
