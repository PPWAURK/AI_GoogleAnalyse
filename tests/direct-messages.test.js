import { test } from "node:test";
import assert from "node:assert/strict";
import { parseEmails, toRecipients, sendDirectMessages } from "../src/nodes/direct-messages.js";

test("parseEmails splits on commas, semicolons and whitespace, lowercases, dedupes and drops junk", () => {
  assert.deepEqual(parseEmails("Anna@zhao.fr, bob@zhao.fr;ANNA@zhao.fr  oops  "), ["anna@zhao.fr", "bob@zhao.fr"]);
  assert.deepEqual(parseEmails(""), []);
  assert.deepEqual(parseEmails(undefined), []);
});

test("toRecipients sends the same text to the configured address", () => {
  assert.deepEqual(toRecipients("hello", "Me@zhao.fr"), [{ email: "me@zhao.fr", text: "hello" }]);
  assert.deepEqual(toRecipients("hello", ""), []);
});

test("sendDirectMessages posts one message per recipient using the email id type", async () => {
  const calls = [];
  const http = async (o) => { calls.push(o); return { code: 0, data: {} }; };
  const out = await sendDirectMessages([{ email: "a@x.fr", text: "hi\nthere" }], { apiBase: "https://x", token: "tok", http });
  assert.equal(calls[0].url, "https://x/open-apis/im/v1/messages?receive_id_type=email");
  assert.equal(calls[0].headers.Authorization, "Bearer tok");
  assert.deepEqual(calls[0].body, { receive_id: "a@x.fr", msg_type: "text", content: JSON.stringify({ text: "hi\nthere" }) });
  assert.deepEqual(out, { sent: 1, failed: [] });
});

test("one failing recipient is reported but the others still get their message", async () => {
  const http = async (o) => (o.body.receive_id === "bad@x.fr" ? { code: 230013, msg: "no availability" } : { code: 0, data: {} });
  const out = await sendDirectMessages([{ email: "bad@x.fr", text: "t" }, { email: "ok@x.fr", text: "t" }], { apiBase: "https://x", token: "t", http });
  assert.equal(out.sent, 1);
  assert.deepEqual(out.failed, [{ email: "bad@x.fr", error: "230013: no availability" }]);
});

test("an HTTP 400 from Lark is read as a per-recipient failure, with its error code", async () => {
  // n8n 的 httpRequest 遇到 4xx 默认直接抛错，只有 ignoreHttpStatusErrors 时才返回响应体
  const http = async (o) => {
    if (o.body.receive_id !== "bad@x.fr") return { code: 0, data: {} };
    if (!o.ignoreHttpStatusErrors) throw new Error("Request failed with status code 400");
    return { code: 230013, msg: "Bot has NO availability to this user." };
  };
  const out = await sendDirectMessages([{ email: "ok@x.fr", text: "t" }, { email: "bad@x.fr", text: "t" }], { apiBase: "https://x", token: "t", http });
  assert.equal(out.sent, 1);
  assert.deepEqual(out.failed, [{ email: "bad@x.fr", error: "230013: Bot has NO availability to this user." }]);
});

test("a request that throws does not stop the remaining recipients", async () => {
  const http = async (o) => { if (o.body.receive_id === "bad@x.fr") throw new Error("ETIMEDOUT"); return { code: 0, data: {} }; };
  const out = await sendDirectMessages([{ email: "bad@x.fr", text: "t" }, { email: "ok@x.fr", text: "t" }], { apiBase: "https://x", token: "t", http });
  assert.equal(out.sent, 1);
  assert.deepEqual(out.failed, [{ email: "bad@x.fr", error: "ETIMEDOUT" }]);
});

test("when every send fails the node throws, so a missing permission cannot go unnoticed", async () => {
  const http = async () => ({ code: 99991672, msg: "Access denied. scope im:message:send_as_bot" });
  await assert.rejects(() => sendDirectMessages([{ email: "a@x.fr", text: "t" }], { apiBase: "https://x", token: "t", http }), /im:message:send_as_bot/);
});

test("no messages means nothing is sent and nothing fails", async () => {
  assert.deepEqual(await sendDirectMessages([], { apiBase: "https://x", token: "t", http: async () => { throw new Error("should not be called"); } }), { sent: 0, failed: [] });
});

test("a missing recipient address is reported loudly instead of silently dropping the notification", async () => {
  const { requireRecipients } = await import("../src/nodes/direct-messages.js");
  assert.throws(() => requireRecipients(toRecipients("t", "")), /LARK_NOTIFY_EMAIL/);
  assert.deepEqual(requireRecipients([{ email: "a@x.fr", text: "t" }]), [{ email: "a@x.fr", text: "t" }]);
});
