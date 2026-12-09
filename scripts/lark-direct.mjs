import { bundle } from "./bundle.mjs";
import { code } from "./n8n-nodes.mjs";

/**
 * 把上一个节点输出的 text 私信给 LARK_NOTIFY_EMAIL 指定的人（n8n 环境变量，可填多个邮箱）。
 * 需要工作流里有名为 Config（含 larkApiBase）和 Lark Token 的节点。
 */
export function larkDirect(name, position) {
  return code(name, bundle(["src/nodes/direct-messages.js"], `
const cfg = $('Config').first().json;
const token = $('Lark Token').first().json.tenant_access_token;
const http = (o) => this.helpers.httpRequest(o);
const messages = requireRecipients(toRecipients($input.first().json.text, $env.LARK_NOTIFY_EMAIL));
return [{ json: await sendDirectMessages(messages, { apiBase: cfg.larkApiBase, token, http }) }];`), position);
}
