import { test } from "node:test";
import assert from "node:assert/strict";
import { createModelCaller } from "../src/lib/llm.js";

const reply = (status, body) => async () => ({ ok: status < 400, status, statusText: "x", json: async () => body });

test("uses OpenRouter when its key is set and returns the message text", async () => {
  const { call, model } = createModelCaller({ OPENROUTER_API_KEY: "sk-or-1" }, { fetchImpl: reply(200, { choices: [{ message: { content: "hi" } }] }) });
  assert.match(model, /nemotron/);
  assert.equal(await call({ system: "s", user: "u" }), "hi");
});

test("falls back to Anthropic and honours AI_MODEL", async () => {
  const { call, model } = createModelCaller({ ANTHROPIC_API_KEY: "k", AI_MODEL: "claude-sonnet-5-5" }, { fetchImpl: reply(200, { content: [{ text: "ok" }] }) });
  assert.equal(model, "claude-sonnet-5-5");
  assert.equal(await call({ system: "s", user: "u" }), "ok");
});

test("retries rate-limited calls with backoff, then succeeds", async () => {
  let n = 0;
  const fetchImpl = async () => (++n < 3
    ? { ok: false, status: 429, statusText: "x", json: async () => ({ error: { code: 429, message: "slow down" } }) }
    : { ok: true, status: 200, statusText: "ok", json: async () => ({ choices: [{ message: { content: "done" } }] }) });
  const waits = [];
  const { call } = createModelCaller({ OPENROUTER_API_KEY: "k" }, { fetchImpl, wait: async (ms) => waits.push(ms) });
  assert.equal(await call({ system: "s", user: "u" }), "done");
  assert.deepEqual(waits, [8000, 16000]);
});

test("a non-retryable error is thrown with the provider message", async () => {
  const { call } = createModelCaller({ OPENROUTER_API_KEY: "k" }, { fetchImpl: reply(401, { error: { code: 401, message: "bad key" } }) });
  await assert.rejects(() => call({ system: "s", user: "u" }), /OpenRouter 401: bad key/);
});

test("missing or placeholder keys fail fast with a clear message", () => {
  assert.throws(() => createModelCaller({}), /OPENROUTER_API_KEY/);
  assert.throws(() => createModelCaller({ ANTHROPIC_API_KEY: "sk-ant-xxxxxxxx" }), /OPENROUTER_API_KEY/);
});

test("gives up with a clear error when rate-limit backoff would exceed the time budget", async () => {
  const fetchImpl = async () => ({ ok: false, status: 429, statusText: "x", json: async () => ({ error: { code: 429, message: "slow down" } }) });
  const waits = [];
  const { call } = createModelCaller({ OPENROUTER_API_KEY: "k" }, { fetchImpl, wait: async (ms) => waits.push(ms), budgetMs: 20000, now: () => 0 });
  await assert.rejects(() => call({ system: "s", user: "u" }), /budget de temps dépassé/);
  assert.deepEqual(waits, [8000, 16000].slice(0, waits.length));
});

test("a claude-* model goes to Anthropic even when an OpenRouter key is also set", async () => {
  const urls = [];
  const fetchImpl = async (url) => { urls.push(url); return { ok: true, status: 200, json: async () => ({ content: [{ text: "ok" }] }) }; };
  const { call, model } = createModelCaller({ OPENROUTER_API_KEY: "sk-or-1", ANTHROPIC_API_KEY: "sk-ant-1", AI_MODEL: "claude-haiku-5-5" }, { fetchImpl });
  assert.equal(await call({ system: "s", user: "u" }), "ok");
  assert.equal(model, "claude-haiku-5-5");
  assert.match(urls[0], /api\.anthropic\.com/);
});

test("a claude-* model without an Anthropic key fails fast", () => {
  assert.throws(() => createModelCaller({ OPENROUTER_API_KEY: "sk-or-1", AI_MODEL: "claude-haiku-5-5" }), /ANTHROPIC_API_KEY/);
});
