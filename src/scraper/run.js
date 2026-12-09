#!/usr/bin/env node
// 用法：
//   node src/scraper/run.js login      打开 Chrome，手动登录 Google（只需一次）
//   node src/scraper/run.js scrape     抓取所有 collection_mode=SCRAPER 的门店并写入 Lark
//   node src/scraper/run.js scrape ZHAO-001   只抓一家
import { chromium } from "playwright-core";
import { openChromeForLogin, openScraperBrowser } from "./browser.js";
import { scrapePlace, BlockedError } from "./maps.js";
import { toRecords, diffScraped } from "./to-records.js";
import { createLarkClient, cleanFields } from "../nodes/lark-upsert.js";
import { larkTextFilter } from "../lib/lark.js";
import { run as summarize } from "../nodes/summarize-run.js";
import { parisDateString, parisMonthRange, previousMonth, parisMonthString } from "../lib/time.js";

const env = (k, fallback) => {
  const v = process.env[k] ?? fallback;
  if (v === undefined) throw new Error(`缺少环境变量 ${k}`);
  return v;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const STORE_GAP_MS = [20000, 45000];

async function login() {
  console.log("即将打开一个普通的 Chrome 窗口：请手动登录 Google 账号（建议专用账号），完成后关闭整个 Chrome。");
  console.log("脚本不会读取或保存你的密码，只是复用 Chrome 自己保存的登录状态。");
  await openChromeForLogin();
  console.log("Chrome 已关闭。若已成功登录，下一步：npm run scrape -- <store_id>；若登录未完成，请重新运行 npm run scrape:login。");
}

async function larkToken(apiBase) {
  const res = await fetch(`${apiBase}/open-apis/auth/v3/tenant_access_token/internal`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ app_id: env("LARK_APP_ID"), app_secret: env("LARK_APP_SECRET") }),
  });
  const body = await res.json();
  if (body.code !== 0) throw new Error(`Lark token error ${body.code}: ${body.msg}`);
  return body.tenant_access_token;
}

async function notify(text) {
  const url = process.env.LARK_WEBHOOK_URL;
  if (!url) return console.log(text);
  await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ msg_type: "text", content: { text } }) });
}

async function scrapeAll(onlyStore) {
  const apiBase = env("LARK_API_BASE", "https://open.larksuite.com");
  const cfg = {
    app: env("LARK_APP_TOKEN"), stores: env("LARK_STORES_TABLE_ID"),
    reviews: env("LARK_REVIEWS_TABLE_ID"), snapshots: env("LARK_SNAPSHOTS_TABLE_ID"),
  };
  const keepText = process.env.KEEP_REVIEW_TEXT === "true";
  const client = createLarkClient({
    apiBase, appToken: cfg.app, token: await larkToken(apiBase),
    http: async ({ method, url, headers, body }) => (await fetch(url, { method, headers, body: JSON.stringify(body) })).json(),
  });
  let stores = await client.search(cfg.stores, [{ field_name: "collection_mode", operator: "is", value: ["SCRAPER"] }]);
  stores = stores.filter((s) => s.is_active !== false && s.store_id && s.google_maps_url && (!onlyStore || s.store_id === onlyStore));
  if (stores.length === 0) return console.log("没有需要抓取的门店。");

  const nowMs = Date.now();
  const stopBeforeMs = parisMonthRange(previousMonth(parisMonthString(nowMs))).startMs;
  const session = await openScraperBrowser(chromium);
  const ctx = session.context;
  const results = [];
  let blocked = null;
  try {
    for (const [i, store] of stores.entries()) {
      if (i > 0) await sleep(STORE_GAP_MS[0] + Math.random() * (STORE_GAP_MS[1] - STORE_GAP_MS[0]));
      const page = await ctx.newPage();
      try {
        const scraped = await scrapePlace(page, { url: store.google_maps_url, stopBeforeMs, nowMs, log: console.log });
        const out = toRecords(scraped, store, nowMs, keepText);
        const existing = await client.search(cfg.reviews, [larkTextFilter("store_id", store.store_id)], ["review_key", "rating", "has_reply"]);
        const { toCreate, toUpdate } = diffScraped(out.reviews, existing);
        const created = toCreate.length ? await client.batchCreate(cfg.reviews, toCreate.map((r) => ({ fields: cleanFields(r.fields) }))) : 0;
        const updated = toUpdate.length ? await client.batchUpdate(cfg.reviews, toUpdate.map((r) => ({ record_id: r.record_id, fields: cleanFields(r.fields) }))) : 0;
        await client.upsertByKey(cfg.snapshots, "snapshot_key", cleanFields(out.snapshot));
        await client.batchUpdate(cfg.stores, [{ record_id: store.record_id, fields: { last_sync_at: nowMs, last_sync_status: "OK" } }]);
        results.push({ store_id: store.store_id, status: "OK", created, updated });
        console.log(`${store.store_id}: 总数 ${scraped.total}，评论 ${out.reviews.length} 条${scraped.limited ? "（未登录或排序失败，样本不完整）" : ""}`);
      } catch (e) {
        results.push({ store_id: store.store_id, status: "FAILED", error: e.message });
        await client.batchUpdate(cfg.stores, [{ record_id: store.record_id, fields: { last_sync_at: nowMs, last_sync_status: "FAILED" } }]).catch(() => {});
        if (e instanceof BlockedError) { blocked = e; break; }
      } finally {
        await page.close().catch(() => {});
      }
    }
  } finally {
    await session.close();
  }
  const summary = summarize(results, parisDateString(nowMs));
  await notify(blocked ? `${summary.text}\n⚠ 被 Google 拦截，已中止本轮抓取。请隔几天再试，并检查频率。` : summary.text);
}

const [cmd, arg] = process.argv.slice(2);
const main = cmd === "login" ? login : cmd === "scrape" ? () => scrapeAll(arg) : null;
if (!main) {
  console.error("用法: node src/scraper/run.js <login|scrape> [store_id]");
  process.exit(2);
}
main().catch((e) => { console.error(e); process.exit(1); });
