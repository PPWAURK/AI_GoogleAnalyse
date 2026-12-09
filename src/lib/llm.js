// 统一的大模型调用：AI_MODEL 是 claude-* 时直连 Anthropic；否则有 OPENROUTER_API_KEY 用 OpenRouter（可用免费模型），没有则用 Anthropic。
const MAX_TOKENS = 4096;
const RETRY_STATUSES = new Set([429, 502, 503]);
const MAX_ATTEMPTS = 5;
const BACKOFF_MS = 8000;
const DEFAULT_MODELS = { openrouter: "nvidia/nemotron-3-ultra-550b-a55b:free", anthropic: "claude-haiku-5-5" };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** env 为 process.env；返回 { model, call({system, user}) → 文本 }。 */
export function createModelCaller(env, { fetchImpl = fetch, wait = sleep, budgetMs = Infinity, now = Date.now } = {}) {
  const deadline = now() + budgetMs; // 总时间预算：n8n Code 节点 60 秒会被强制中断，这里提前自己认输并带上原因
  const wantsClaude = /^claude-/.test(env.AI_MODEL ?? ""); // 指定了 claude-* 模型就直连 Anthropic，不管有没有 OpenRouter key
  const useOpenRouter = !wantsClaude && Boolean(env.OPENROUTER_API_KEY);
  const key = useOpenRouter ? env.OPENROUTER_API_KEY : env.ANTHROPIC_API_KEY;
  if (!key || key.includes("xxxx")) {
    throw new Error(wantsClaude ? `Le modèle ${env.AI_MODEL} nécessite ANTHROPIC_API_KEY dans les variables d'environnement` : "请在 .env 里填写 OPENROUTER_API_KEY（或 ANTHROPIC_API_KEY）");
  }
  const model = env.AI_MODEL || DEFAULT_MODELS[useOpenRouter ? "openrouter" : "anthropic"];

  const remaining = () => Math.max(1000, deadline - now());

  async function once({ system, user }) {
    if (useOpenRouter) {
      const res = await fetchImpl("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        timeoutMs: remaining(),
        headers: { Authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({ model, max_tokens: MAX_TOKENS, temperature: 0, messages: [{ role: "system", content: system }, { role: "user", content: user }] }),
      });
      const body = await res.json();
      return { status: Number(body.error?.code ?? res.status), error: body.error ? `${body.error.message}${body.error.metadata?.raw ? ` (${String(body.error.metadata.raw).slice(0, 160)})` : ""}` : (res.ok ? null : res.statusText), text: body.choices?.[0]?.message?.content ?? "" };
    }
    const res = await fetchImpl("https://api.anthropic.com/v1/messages", {
      method: "POST",
      timeoutMs: remaining(),
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model, max_tokens: MAX_TOKENS, system, messages: [{ role: "user", content: user }] }),
    });
    const body = await res.json();
    return { status: res.status, error: res.ok ? null : (body.error?.message ?? res.statusText), text: (body.content ?? []).map((c) => c.text ?? "").join("") };
  }

  async function call(prompt) {
    for (let attempt = 1; ; attempt += 1) {
      const out = await once(prompt);
      if (!out.error) return out.text;
      if (RETRY_STATUSES.has(out.status) && attempt < MAX_ATTEMPTS) {
        if (now() + BACKOFF_MS * attempt >= deadline) throw new Error(`Modèle saturé (HTTP ${out.status}), budget de temps dépassé, nouvel essai automatique demain`);
        console.log(`  ${model} 限流（${out.status}），${(BACKOFF_MS * attempt) / 1000} 秒后重试 ${attempt}/${MAX_ATTEMPTS - 1}……`);
        await wait(BACKOFF_MS * attempt);
        continue;
      }
      throw new Error(`${useOpenRouter ? "OpenRouter" : "Anthropic"} ${out.status}: ${out.error}`);
    }
  }
  return { model, call };
}
