// 本机转发：/go/N 跳到第 N 位候选人的 Indeed CV 链接；/ingest 页面把浏览器读到的 CV 文本交给服务端，
// 服务端带 force=true 提交给 n8n 的「Indeed CV | 2 Analyser et écrire」webhook。只监听 127.0.0.1。
import http from "node:http";
import { readFileSync, appendFileSync, existsSync } from "node:fs";

const DIR = process.env.INDEED_RUN_DIR ? process.env.INDEED_RUN_DIR.replace(/\/?$/, "/") : new URL(".", import.meta.url).pathname;
const queuePath = DIR + "indeed-queue.json";
const queue = existsSync(queuePath) ? JSON.parse(readFileSync(queuePath, "utf8")) : [];
const LIST_FILE = DIR + "indeed-list.jsonl";
const WEBHOOK = "https://n8n.zhaosfamily.com/webhook/indeed-cv-submit";
const KEY = process.env.INDEED_HOOK_KEY;
const DRY = process.env.DRY === "1";
const LOG = DIR + "relay-log.jsonl";
if (!KEY) throw new Error("缺少 INDEED_HOOK_KEY");

let current = -1;
const results = new Map();
const log = (o) => {
  appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), ...o }) + "\n");
};

const INGEST_HTML = `<!doctype html><meta charset="utf-8"><body style="font:14px sans-serif"><p id="s">envoi…</p><script>
(async()=>{try{const p=JSON.parse(decodeURIComponent(location.hash.slice(1)));
const r=await fetch('/api/submit',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p)});
document.getElementById('s').textContent=await r.text();}catch(e){document.getElementById('s').textContent='ERR '+e.message}})();
</script>`;

// 候选人名单页（employers.indeed.com/candidates）读到的行，用 URL 片段交给本机，追加到 indeed-list.jsonl。
const INGEST_LIST_HTML = `<!doctype html><meta charset="utf-8"><body style="font:14px sans-serif"><p id="s">envoi…</p><script>
(async()=>{try{const p=JSON.parse(decodeURIComponent(location.hash.slice(1)));
const r=await fetch('/api/list',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p)});
document.getElementById('s').textContent=await r.text();}catch(e){document.getElementById('s').textContent='ERR '+e.message}})();
</script>`;

const readBody = (req) =>
  new Promise((resolve) => {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", () => resolve(b));
  });

async function submit(n, payload) {
  const item = queue[n];
  if (!item) return { ok: false, reason: "no_item" };
  const text = String(payload.text || "");
  if (text.length < 200) return { ok: false, reason: "text_too_short", len: text.length };
  const res = await fetch(WEBHOOK, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      k: KEY,
      recordId: item.recordId,
      tableId: item.table,
      pageName: payload.pageName || "",
      resumeText: text.slice(0, 20000),
      force: true,
      dryRun: DRY,
    }),
  });
  return { ok: res.ok, status: res.status, len: text.length };
}

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname.startsWith("/go/")) {
      const n = Number(url.pathname.slice(4));
      if (!queue[n]) return res.writeHead(404).end("no such item");
      current = n;
      return res.writeHead(302, { Location: queue[n].cv }).end();
    }
    if (url.pathname === "/ingest-list") return res.writeHead(200, { "Content-Type": "text/html" }).end(INGEST_LIST_HTML);
    if (url.pathname === "/api/list" && req.method === "POST") {
      const payload = JSON.parse((await readBody(req)) || "{}");
      const rows = Array.isArray(payload.rows) ? payload.rows : [];
      for (const row of rows) appendFileSync(LIST_FILE, JSON.stringify(row) + "\n");
      log({ list: rows.length });
      return res.writeHead(200).end("list ok " + rows.length);
    }
    if (url.pathname === "/ingest") return res.writeHead(200, { "Content-Type": "text/html" }).end(INGEST_HTML);
    if (url.pathname === "/api/submit" && req.method === "POST") {
      const payload = JSON.parse((await readBody(req)) || "{}");
      const n = current;
      const out = await submit(n, payload).catch((e) => ({ ok: false, reason: "error " + e.message }));
      results.set(n, out);
      log({ n, name: queue[n]?.name, ...out });
      return res.writeHead(200).end(out.ok ? "ok " + queue[n].name : "FAIL " + JSON.stringify(out));
    }
    if (url.pathname === "/status") {
      const vals = [...results.entries()];
      return res
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify({ total: queue.length, done: vals.filter(([, v]) => v.ok).length, failed: vals.filter(([, v]) => !v.ok).map(([n, v]) => ({ n, name: queue[n]?.name, ...v })) }));
    }
    res.writeHead(404).end();
  })
  .listen(8765, "127.0.0.1", () => console.log("relay ready", queue.length, DRY ? "(DRY)" : ""));
