import { test } from "node:test";
import assert from "node:assert/strict";
import { buildWorkflowA } from "../scripts/workflow-a.mjs";
import { buildWorkflowB } from "../scripts/workflow-b.mjs";
import { buildWorkflowC } from "../scripts/workflow-c.mjs";

const workflows = [buildWorkflowA(), buildWorkflowB(), buildWorkflowC()].map((w) => w.toJSON());

function* stringParams(value, path = "") {
  if (typeof value === "string") yield [path, value];
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) yield* stringParams(v, `${path}.${k}`);
  }
}

// n8n 把 "}}" 当作表达式结束符：表达式内部出现 "}}"（如嵌套对象的结尾）会被提前截断，报 invalid syntax。
test("no n8n expression contains a premature }} inside its JavaScript", () => {
  for (const wf of workflows) {
    for (const node of wf.nodes) {
      for (const [path, value] of stringParams(node.parameters)) {
        if (!value.startsWith("=")) continue;
        for (const match of value.matchAll(/\{\{([\s\S]*?)\}\}/g)) {
          const inner = match[1];
          const opens = (inner.match(/\{/g) ?? []).length;
          const closes = (inner.match(/\}/g) ?? []).length;
          assert.equal(opens, closes, `${wf.name} / ${node.name}${path}: unbalanced braces in expression ${match[0].slice(0, 120)}`);
        }
      }
    }
  }
});

// n8n 导出的 HTTP 节点里，翻页配置是 options.pagination.pagination；少一层时 n8n 导入不报错，但会忽略翻页，只发一次请求。
test("every paginated HTTP node nests its settings under options.pagination.pagination", () => {
  let checked = 0;
  for (const wf of workflows) {
    for (const node of wf.nodes.filter((n) => n.type === "n8n-nodes-base.httpRequest" && n.parameters.options?.pagination)) {
      const inner = node.parameters.options.pagination.pagination;
      assert.ok(inner, `${wf.name} / ${node.name}: missing options.pagination.pagination`);
      assert.ok(inner.parameters?.parameters?.length > 0, `${wf.name} / ${node.name}: no pagination parameters`);
      assert.equal(inner.completeExpression?.startsWith("={{"), true, `${wf.name} / ${node.name}: bad completeExpression`);
      checked += 1;
    }
  }
  assert.ok(checked >= 4, `expected paginated nodes in A and C, found ${checked}`);
});

// Lark 的日期字段（type 5）不支持 isGreaterEqual / isLessEqual，会返回 1254018 InvalidFilter。
test("Lark search nodes never filter date fields with unsupported operators", () => {
  const DATE_FIELDS = ["observed_date", "review_date", "start_snapshot_date", "end_snapshot_date"];
  const UNSUPPORTED = ["isGreaterEqual", "isLessEqual"];
  for (const wf of workflows) {
    for (const node of wf.nodes.filter((n) => typeof n.parameters.jsonBody === "string")) {
      for (const field of DATE_FIELDS) {
        for (const op of UNSUPPORTED) {
          const pattern = new RegExp(`"field_name":"${field}","operator":"${op}"`);
          assert.ok(!pattern.test(node.parameters.jsonBody), `${wf.name} / ${node.name}: ${field} with ${op}`);
        }
      }
    }
  }
});

import { larkSearch } from "../scripts/n8n-nodes.mjs";

test("larkSearch rewrites expression values to String() and omits the filter when there are no conditions", () => {
  const withCondition = larkSearch("X", { table: "t", conditions: [{ field_name: "f", operator: "is", value: ["={{ $json.id }}"] }] }, [0, 0]);
  assert.match(withCondition.parameters.jsonBody, /String\(\$json\.id\)/);
  const none = larkSearch("Y", { table: "t", conditions: [], fieldNames: ["a"] }, [0, 0]);
  assert.equal(none.parameters.jsonBody.includes('"filter"'), false);
  assert.ok(none.parameters.jsonBody.includes('"field_names"'));
});
