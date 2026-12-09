// 列出「还没被 AI 分析」的 Indeed 候选人（有 CV 链接、Score 为空），写成转发服务用的队列文件。
// 用法：node --env-file=.env scripts/indeed-pending.mjs <输出.json> [--max 40]
// 需要：LARK_APP_ID, LARK_APP_SECRET, LARK_RECRUIT_APP_TOKEN, LARK_RECRUIT_TABLE_IDS（逗号分隔）
import { writeFileSync } from "node:fs";

const API = "https://open.larksuite.com/open-apis";

const env = (k) => {
  const v = process.env[k];
  if (!v) throw new Error(`缺少环境变量 ${k}`);
  return v;
};

export const isPending = (fields) =>
  fields["Sources de recrutement"] === "Indeed" &&
  /^https?:\/\//.test(String(fields["CV"] ?? "").trim()) &&
  (fields["Score de correspondance IA"] == null || fields["Score de correspondance IA"] === "");

// 重新分析模式：已有分数但还没有「Instabilité」判断的 Indeed 候选人
export const isMissingInstability = (fields) =>
  fields["Sources de recrutement"] === "Indeed" &&
  /^https?:\/\//.test(String(fields["CV"] ?? "").trim()) &&
  (fields["Instabilité"] == null || fields["Instabilité"] === "");

async function lark(token, path) {
  const res = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  const json = await res.json();
  if (json.code !== 0) throw new Error(`${path} → ${json.code} ${json.msg}`);
  return json.data;
}

async function main() {
  const [out] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  if (!out) throw new Error("用法: indeed-pending.mjs <输出.json> [--max N]");
  const redo = process.argv.includes("--missing-instability");
  const maxArg = process.argv.indexOf("--max");
  const max = maxArg > 0 ? Number(process.argv[maxArg + 1]) : 40;

  const auth = await fetch(`${API}/auth/v3/tenant_access_token/internal`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ app_id: env("LARK_APP_ID"), app_secret: env("LARK_APP_SECRET") }),
  }).then((r) => r.json());
  if (auth.code !== 0) throw new Error(`鉴权失败: ${auth.msg}`);

  const app = env("LARK_RECRUIT_APP_TOKEN");
  const queue = [];
  for (const table of env("LARK_RECRUIT_TABLE_IDS").split(",")) {
    let pageToken = "";
    do {
      const q = `page_size=100${pageToken ? `&page_token=${pageToken}` : ""}`;
      const data = await lark(auth.tenant_access_token, `/bitable/v1/apps/${app}/tables/${table}/records?${q}`);
      for (const r of data.items) {
        if ((redo ? isMissingInstability : isPending)(r.fields)) {
          queue.push({ table, recordId: r.record_id, name: String(r.fields["Nom et prénom"] ?? ""), cv: String(r.fields["CV"]).trim() });
        }
      }
      pageToken = data.has_more ? data.page_token : "";
    } while (pageToken);
  }
  writeFileSync(out, JSON.stringify(queue.slice(0, max), null, 1));
  console.log(JSON.stringify({ pending: queue.length, queued: Math.min(queue.length, max) }));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
