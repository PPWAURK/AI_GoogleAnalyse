// n8n 节点构造器：集中定义节点类型/版本与参数形状，工作流文件只描述业务。
import { randomUUID } from "node:crypto";

export function node(name, type, typeVersion, parameters, position, extra = {}) {
  return { id: randomUUID(), name, type, typeVersion, parameters, position, ...extra };
}

export function schedule(name, cron, position) {
  return node(name, "n8n-nodes-base.scheduleTrigger", 1.2, {
    rule: { interval: [{ field: "cronExpression", expression: cron }] },
  }, position);
}

export function setConfig(name, fields, position) {
  const assignments = Object.entries(fields).map(([key, value]) => ({
    id: randomUUID(),
    name: key,
    value,
    type: typeof value === "boolean" ? "boolean" : typeof value === "number" ? "number" : "string",
  }));
  return node(name, "n8n-nodes-base.set", 3.4, { assignments: { assignments }, options: {} }, position);
}

export function passThrough(name, position) {
  return node(name, "n8n-nodes-base.set", 3.4, { assignments: { assignments: [] }, includeOtherFields: true, options: {} }, position);
}

export function code(name, jsCode, position, extra = {}) {
  return node(name, "n8n-nodes-base.code", 2, { mode: "runOnceForAllItems", jsCode }, position, extra);
}

export function larkPagination() {
  return {
    pagination: {
      paginationMode: "updateAParameterInEachRequest",
      parameters: { parameters: [{ type: "qs", name: "page_token", value: "={{ $response.body.data.page_token }}" }] },
      paginationCompleteWhen: "other",
      completeExpression: "={{ !$response.body.data.has_more }}",
      limitPagesFetched: true,
      maxRequests: 50,
    },
  };
}

export function http(name, { method, url, headers = {}, query = {}, jsonBody, auth, options = {} }, position, extra = {}) {
  const params = { method, url, options };
  if (Object.keys(headers).length) {
    params.sendHeaders = true;
    params.headerParameters = { parameters: Object.entries(headers).map(([name, value]) => ({ name, value })) };
  }
  if (Object.keys(query).length) {
    params.sendQuery = true;
    params.queryParameters = { parameters: Object.entries(query).map(([name, value]) => ({ name, value })) };
  }
  if (jsonBody !== undefined) {
    params.sendBody = true;
    params.specifyBody = "json";
    params.jsonBody = jsonBody;
  }
  if (auth?.kind === "google") {
    params.authentication = "predefinedCredentialType";
    params.nodeCredentialType = "googleOAuth2Api";
  } else if (auth?.kind === "header") {
    params.authentication = "genericCredentialType";
    params.genericAuthType = "httpHeaderAuth";
  }
  return node(name, "n8n-nodes-base.httpRequest", 4.2, params, position, extra);
}

export function larkSearch(name, { table, conditions, fieldNames }, position) {
  const body = { filter: { conjunction: "and", conditions } };
  if (fieldNames) body.field_names = fieldNames;
  return http(name, {
    method: "POST",
    url: `={{ $('Config').first().json.larkApiBase }}/open-apis/bitable/v1/apps/{{ $('Config').first().json.larkAppToken }}/tables/{{ $('Config').first().json.${table} }}/records/search`,
    query: { page_size: "500" },
    headers: { Authorization: "=Bearer {{ $('Lark Token').first().json.tenant_access_token }}" },
    // 条件值里的 "={{ expr }}" 改写成 String(expr)，避免在表达式内嵌套 {{ }}
    jsonBody: `={{ JSON.stringify(${JSON.stringify(body).replace(/"=\{\{\s*(.*?)\s*\}\}"/g, "String($1)")}) }}`,
    options: larkPagination(),
  }, position, { retryOnFail: true, maxTries: 3, waitBetweenTries: 3000 });
}

export function larkToken(position) {
  return http("Lark Token", {
    method: "POST",
    url: "={{ $('Config').first().json.larkApiBase }}/open-apis/auth/v3/tenant_access_token/internal",
    jsonBody: "={{ JSON.stringify({ app_id: $env.LARK_APP_ID, app_secret: $env.LARK_APP_SECRET }) }}",
  }, position, { retryOnFail: true, maxTries: 3, waitBetweenTries: 3000 });
}

export function larkWebhook(name, textExpression, position) {
  return http(name, {
    method: "POST",
    url: "={{ $env.LARK_WEBHOOK_URL }}",
    jsonBody: `={{ JSON.stringify({ msg_type: "text", content: { text: ${textExpression} } }) }}`,
  }, position);
}

export function ifNode(name, leftValue, position) {
  return node(name, "n8n-nodes-base.if", 2.2, {
    conditions: {
      options: { caseSensitive: true, leftValue: "", typeValidation: "loose", version: 2 },
      conditions: [{ id: randomUUID(), leftValue, rightValue: "", operator: { type: "boolean", operation: "true", singleValue: true } }],
      combinator: "and",
    },
    options: {},
  }, position);
}

export function switchNode(name, leftValue, outputs, position) {
  return node(name, "n8n-nodes-base.switch", 3.2, {
    rules: {
      values: outputs.map((value) => ({
        conditions: {
          options: { caseSensitive: true, leftValue: "", typeValidation: "strict", version: 2 },
          conditions: [{ id: randomUUID(), leftValue, rightValue: value, operator: { type: "string", operation: "equals" } }],
          combinator: "and",
        },
        renameOutput: true,
        outputKey: value,
      })),
    },
    options: { fallbackOutput: "extra" },
  }, position);
}

export function loopNode(name, position) {
  return node(name, "n8n-nodes-base.splitInBatches", 3, { options: {} }, position);
}

export class Workflow {
  constructor(name, { timezone = "Europe/Paris" } = {}) {
    this.name = name;
    this.nodes = [];
    this.connections = {};
    this.settings = { executionOrder: "v1", timezone, saveExecutionProgress: true };
  }
  add(...nodes) {
    this.nodes.push(...nodes);
    return this;
  }
  connect(from, to, fromIndex = 0) {
    const entry = (this.connections[from] ??= { main: [] });
    while (entry.main.length <= fromIndex) entry.main.push([]);
    entry.main[fromIndex].push({ node: to, type: "main", index: 0 });
    return this;
  }
  chain(...names) {
    for (let i = 0; i < names.length - 1; i += 1) this.connect(names[i], names[i + 1]);
    return this;
  }
  toJSON() {
    const names = new Set(this.nodes.map((n) => n.name));
    for (const [from, c] of Object.entries(this.connections)) {
      if (!names.has(from)) throw new Error(`connection from unknown node ${from}`);
      for (const targets of c.main) for (const t of targets) if (!names.has(t.node)) throw new Error(`connection to unknown node ${t.node}`);
    }
    return { name: this.name, nodes: this.nodes, connections: this.connections, settings: this.settings, pinData: {}, meta: { templateCredsSetupCompleted: false } };
  }
}
