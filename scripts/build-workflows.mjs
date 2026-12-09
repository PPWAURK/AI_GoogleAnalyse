import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildWorkflowA } from "./workflow-a.mjs";
import { buildWorkflowB } from "./workflow-b.mjs";
import { buildWorkflowC } from "./workflow-c.mjs";
import { buildWorkflowD } from "./workflow-d.mjs";
import { buildWorkflowE } from "./workflow-e.mjs";
import { buildWorkflowF } from "./workflow-f.mjs";

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "n8n");
mkdirSync(OUT, { recursive: true });

const workflows = [
  ["A-daily-google-collector.json", buildWorkflowA()],
  ["B-manual-collection-reminder.json", buildWorkflowB()],
  ["C-monthly-kpi-aggregator.json", buildWorkflowC()],
  ["D-ai-monthly-analyst.json", buildWorkflowD()],
  ["E-daily-review-classifier.json", buildWorkflowE()],
  ["F-post-review-replies.json", buildWorkflowF()],
];

for (const [file, wf] of workflows) {
  const json = wf.toJSON();
  writeFileSync(resolve(OUT, file), `${JSON.stringify(json, null, 2)}\n`);
  console.log(`${file}: ${json.nodes.length} nodes`);
}
