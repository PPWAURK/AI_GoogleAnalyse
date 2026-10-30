// 解析 Google Maps 页面上的相对时间、计数与星级文本（英文与法文界面）。

const DAY = 86400000;

const UNITS = [
  { re: /^(minute|minutes|min|mins|minute|minutes)$/, ms: 60000 },
  { re: /^(hour|hours|heure|heures|h)$/, ms: 3600000 },
  { re: /^(day|days|jour|jours)$/, ms: DAY },
  { re: /^(week|weeks|semaine|semaines)$/, ms: 7 * DAY },
  { re: /^(month|months|mois)$/, ms: 30 * DAY },
  { re: /^(year|years|an|ans|année|années)$/, ms: 365 * DAY },
];

const WORD_NUMBERS = { a: 1, an: 1, un: 1, une: 1 };

/**
 * "2 weeks ago" / "il y a 3 mois" / "a month ago" / "Edited a year ago" → 近似创建时间(ms)。
 * 精度只到单位粒度（"3 个月前"误差约 ±15 天），调用方应把结果标为近似值。无法解析返回 null。
 */
export function parseRelativeTime(text, nowMs = Date.now()) {
  if (!text) return null;
  const t = String(text).toLowerCase().replace(/^(edited|modifié|modifie)\s+/, "").replace(/^il y a\s+/, "").replace(/\s+ago$/, "").trim();
  if (/^(just now|à l'instant|a l'instant|maintenant)$/.test(t)) return nowMs;
  const m = t.match(/^(\d+|a|an|un|une)\s+([a-zéèêà]+)$/);
  if (!m) return null;
  const n = /^\d+$/.test(m[1]) ? Number(m[1]) : WORD_NUMBERS[m[1]];
  const unit = UNITS.find((u) => u.re.test(m[2]));
  if (!unit || !Number.isFinite(n)) return null;
  return nowMs - n * unit.ms;
}

/** "1,234 reviews" / "1 234 avis" / "(1.2K)" → 整数；无法解析返回 null。 */
export function parseCount(text) {
  if (text === null || text === undefined) return null;
  const s = String(text).replace(/[  ]/g, " ").toLowerCase();
  const k = s.match(/(\d+(?:[.,]\d+)?)\s*k\b/);
  if (k) return Math.round(Number(k[1].replace(",", ".")) * 1000);
  const digits = s.match(/\d[\d\s.,]*/);
  if (!digits) return null;
  const n = Number(digits[0].replace(/[\s.,]/g, ""));
  return Number.isFinite(n) ? n : null;
}

/** "4.3" / "4,3" / "4,3 étoiles" / "Rated 4.0 out of 5" → 数字，限 1..5。 */
export function parseRating(text) {
  if (text === null || text === undefined) return null;
  const m = String(text).match(/(\d(?:[.,]\d)?)/);
  if (!m) return null;
  const n = Number(m[1].replace(",", "."));
  return n >= 1 && n <= 5 ? n : null;
}

/** 检测被 Google 限流/验证码拦截的页面。命中就应立即停止，不要重试或绕过。 */
export function detectBlock({ url = "", title = "", bodyText = "" }) {
  const hay = `${url} ${title} ${bodyText.slice(0, 2000)}`.toLowerCase();
  if (/google\.com\/sorry\//.test(url)) return "RATE_LIMITED";
  if (/unusual traffic|trafic inhabituel|captcha|not a robot|pas un robot/.test(hay)) return "CAPTCHA";
  return null;
}
