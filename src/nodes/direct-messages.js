// 用 Lark 应用机器人给指定的人发私信（receive_id_type=email）。无外部依赖。

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** "A@x.fr, b@x.fr;a@x.fr" → ["a@x.fr","b@x.fr"]：小写、去重、丢弃不像邮箱的片段。 */
export function parseEmails(text) {
  const parts = String(text ?? "").toLowerCase().split(/[\s,;，；]+/).filter((e) => EMAIL_PATTERN.test(e));
  return [...new Set(parts)];
}

/** 同一条文本发给每个收件邮箱（通常只有一个人）。 */
export function toRecipients(text, emailsText) {
  return parseEmails(emailsText).map((email) => ({ email, text }));
}

/** 没有配置收件邮箱时直接报错，而不是悄悄不发。 */
export function requireRecipients(messages) {
  if (messages.length === 0) throw new Error("没有收件人：请在 n8n 环境变量里设置 LARK_NOTIFY_EMAIL（接收通知的 Lark 邮箱）");
  return messages;
}

/** messages: [{email, text}]。部分失败只记录；全部失败则抛错，避免权限没开或邮箱写错时无人发现。 */
export async function sendDirectMessages(messages, { apiBase, token, http }) {
  const out = { sent: 0, failed: [] };
  for (const { email, text } of messages) {
    try {
      const res = await http({
        method: "POST",
        url: `${apiBase}/open-apis/im/v1/messages?receive_id_type=email`,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: { receive_id: email, msg_type: "text", content: JSON.stringify({ text }) },
        json: true,
        ignoreHttpStatusErrors: true, // Lark 用 HTTP 400 返回错误码（如 230013），要读到响应体
      });
      if (res.code === 0) out.sent += 1;
      else out.failed.push({ email, error: `${res.code}: ${res.msg}` });
    } catch (err) {
      out.failed.push({ email, error: err.message });
    }
  }
  if (messages.length > 0 && out.sent === 0) throw new Error(`所有私信都发送失败：${out.failed.map((f) => f.error).join("；")}`);
  return out;
}
