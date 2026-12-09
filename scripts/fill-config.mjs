// 把 n8n/*.json 里的 REPLACE_WITH_* 占位符替换成真实 ID，输出到 n8n/local/（已加入 .gitignore）。
//   npm run fill:config
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const FILES = ["A-daily-google-collector.json", "C-monthly-kpi-aggregator.json", "D-ai-monthly-analyst.json", "E-daily-review-classifier.json"];
const ids = JSON.parse(readFileSync(new URL("../lark/table-ids.local.json", import.meta.url), "utf8"));
const outDir = new URL("../n8n/local/", import.meta.url);
mkdirSync(outDir, { recursive: true });

for (const file of FILES) {
  let text = readFileSync(new URL(`../n8n/${file}`, import.meta.url), "utf8");
  for (const [placeholder, value] of Object.entries(ids)) text = text.replaceAll(placeholder, value);
  const left = [...new Set(text.match(/REPLACE_WITH_[A-Z_]+/g) ?? [])];
  if (left.length > 0) throw new Error(`${file} 还有未填的占位符：${left.join(", ")}`);
  writeFileSync(new URL(file, outDir), text);
  console.log(`已生成 n8n/local/${file}`);
}
