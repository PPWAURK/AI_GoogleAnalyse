import { parseCount, parseRating, parseRelativeTime, detectBlock } from "./parse.js";
import { SEL, TEXT } from "./selectors.js";

export class BlockedError extends Error {
  constructor(reason) {
    super(`Google 拦截了请求（${reason}），已停止，请勿重试或绕过`);
    this.name = "BlockedError";
    this.reason = reason;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jitter = (min, max) => min + Math.random() * (max - min);

async function assertNotBlocked(page) {
  const bodyText = await page.evaluate(() => document.body?.innerText?.slice(0, 2000) ?? "").catch(() => "");
  const reason = detectBlock({ url: page.url(), title: await page.title().catch(() => ""), bodyText });
  if (reason) throw new BlockedError(reason);
}

async function handleConsent(page) {
  if (!page.url().includes("consent.google")) return;
  await page.getByRole("button", { name: TEXT.consentReject }).first().click();
  await page.waitForURL(/google\.com\/maps/, { timeout: 20000 });
}

async function dismissDialog(page) {
  const btn = page.getByRole("button", { name: TEXT.dismiss }).first();
  if (await btn.isVisible().catch(() => false)) await btn.click().catch(() => {});
}

/** 运行在页面里：读取总数与平均星级。总数优先用各星级分布求和，其次用头部文本。 */
export function readHeaderInPage([sel, text]) {
  const starsRe = new RegExp(text.starsLabel.source, "i");
  const ratingRe = new RegExp(text.ratingLabel.source, "i");
  let sum = 0;
  let buckets = 0;
  let rating = null;
  for (const el of document.querySelectorAll(sel.headerRating)) {
    const label = (el.getAttribute("aria-label") || "").trim();
    const m = label.match(starsRe);
    if (m) {
      sum += Number(m[2].replace(/[^\d]/g, ""));
      buckets += 1;
    } else if (rating === null && ratingRe.test(label)) {
      rating = label;
    }
  }
  const headerText = [...document.querySelectorAll("div,span")]
    .map((e) => (e.children.length === 0 ? e.textContent.trim() : ""))
    .find((t) => /^[\d\s  ,.]+\s*(reviews?|avis)$/i.test(t)) ?? null;
  return { histogramTotal: buckets === 5 ? sum : null, headerText, ratingLabel: rating };
}

/** 运行在页面里：提取已加载的评论。不读取评论者姓名与头像。 */
export function extractReviewsInPage([sel, text]) {
  const starRe = /(\d)\s*(?:stars?|étoiles?)/i;
  const moreRe = new RegExp(text.more.source, "i");
  const replyRe = new RegExp(text.ownerReply.source, "i");
  const seen = new Map();
  for (const el of document.querySelectorAll(sel.reviewItem)) {
    const id = el.getAttribute("data-review-id");
    if (!id || seen.has(id)) continue;
    const starEl = el.querySelector(sel.starImg);
    if (!starEl) continue; // 嵌套的同 id 子元素没有星级，跳过
    for (const b of el.querySelectorAll("button")) if (moreRe.test((b.textContent || "").trim())) b.click();
    const star = (starEl.getAttribute("aria-label") || "").match(starRe);
    const timeText = [...el.querySelectorAll("span")]
      .map((s) => s.textContent.trim())
      .find((t) => t.length < 40 && /\b(ago|il y a)\b/i.test(t)) ?? null;
    const textEl = el.querySelector(sel.reviewText);
    seen.set(id, {
      id,
      rating: star ? Number(star[1]) : null,
      timeText,
      text: textEl ? textEl.textContent.trim() : "",
      hasReply: replyRe.test(el.innerText || ""),
    });
  }
  return [...seen.values()];
}

async function chooseNewest(page) {
  await page.getByRole("button", { name: TEXT.sortButton }).first().click();
  await sleep(jitter(800, 1500));
  const dialog = page.getByRole("button", { name: TEXT.dismiss }).first();
  if (await dialog.isVisible().catch(() => false)) {
    await dialog.click().catch(() => {});
    return false; // 登录墙：排序需要登录
  }
  const item = page.getByText(TEXT.sortNewest).first();
  if (!(await item.isVisible({ timeout: 3000 }).catch(() => false))) return false;
  await item.click();
  await sleep(jitter(1500, 2500));
  return true;
}

async function scrollReviews(page) {
  return page.evaluate((selector) => {
    const first = document.querySelector(selector);
    let el = first;
    while (el && el.scrollHeight <= el.clientHeight + 5) el = el.parentElement;
    if (!el) return false;
    el.scrollBy(0, 4000);
    return true;
  }, SEL.reviewItem);
}

/**
 * 抓取单个门店页面。
 * opts: { url, maxReviews, stopBeforeMs, nowMs, maxScrolls, log }
 * 返回 { rating, total, reviews[], sorted, limited }。limited=true 表示未登录/排序失败，评论样本不完整。
 */
export async function scrapePlace(page, opts) {
  const { url, maxReviews = 300, stopBeforeMs = null, nowMs = Date.now(), maxScrolls = 80, log = () => {} } = opts;
  const target = new URL(url);
  target.searchParams.set("hl", "en");
  await page.goto(target.toString(), { waitUntil: "domcontentloaded", timeout: 45000 });
  await sleep(jitter(1500, 2500));
  await handleConsent(page);
  await assertNotBlocked(page);

  await page.getByRole("tab", { name: TEXT.reviewsTab }).first().click({ timeout: 15000 });
  await sleep(jitter(2500, 3500));
  await assertNotBlocked(page);

  const header = await page.evaluate(readHeaderInPage, [SEL, { starsLabel: { source: TEXT.starsLabel.source }, ratingLabel: { source: TEXT.ratingLabel.source } }]);
  const total = header.histogramTotal ?? parseCount(header.headerText);
  const rating = parseRating(header.ratingLabel);
  if (total === null) throw new Error("读取评论总数失败：页面结构可能已改版，请检查 selectors.js");

  const sorted = await chooseNewest(page).catch((e) => {
    log(`排序失败：${e.message}`);
    return false;
  });
  await dismissDialog(page);
  await sleep(jitter(800, 1500));
  await page.waitForSelector(SEL.reviewItem, { timeout: 10000 }).catch(() => log("评论列表未出现"));

  let reviews = [];
  let stagnant = 0;
  for (let i = 0; i < maxScrolls; i += 1) {
    reviews = await page.evaluate(extractReviewsInPage, [SEL, { more: { source: TEXT.more.source }, ownerReply: { source: TEXT.ownerReply.source } }]);
    if (reviews.length >= maxReviews) break;
    if (sorted && stopBeforeMs !== null) {
      const oldest = reviews.map((r) => parseRelativeTime(r.timeText, nowMs)).filter((t) => t !== null).sort((a, b) => a - b)[0];
      if (oldest !== undefined && oldest < stopBeforeMs) break;
    }
    const before = reviews.length;
    const scrolled = await scrollReviews(page);
    await sleep(jitter(1500, 3000));
    await assertNotBlocked(page);
    const after = (await page.evaluate(extractReviewsInPage, [SEL, { more: { source: TEXT.more.source }, ownerReply: { source: TEXT.ownerReply.source } }])).length;
    stagnant = after === before || !scrolled ? stagnant + 1 : 0;
    if (stagnant >= 3) break;
  }
  reviews = reviews.slice(0, maxReviews);
  return { rating, total, reviews, sorted, limited: !sorted || reviews.length < Math.min(total, 6) };
}
