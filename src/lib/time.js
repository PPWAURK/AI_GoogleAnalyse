// Europe/Paris 时区的月份与日期工具。只依赖 Intl。

const PARIS = "Europe/Paris";
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

function parisParts(date) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: PARIS,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false, weekday: "short",
  });
  const parts = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
  return {
    year: Number(parts.year), month: Number(parts.month), day: Number(parts.day),
    hour: Number(parts.hour) % 24, minute: Number(parts.minute), second: Number(parts.second),
    weekday: parts.weekday,
  };
}

/** Paris 时区偏移（分钟），date 时刻。 */
function parisOffsetMinutes(date) {
  const p = parisParts(date);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - date.getTime()) / 60000);
}

/** 把 Paris 本地时间转成 UTC 毫秒。 */
export function parisLocalToUtcMs(year, month, day, hour = 0, minute = 0) {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const offset = parisOffsetMinutes(new Date(guess));
  const first = guess - offset * 60000;
  // 夏令时切换日二次校正
  const offset2 = parisOffsetMinutes(new Date(first));
  return offset2 === offset ? first : guess - offset2 * 60000;
}

export function parisDateString(input) {
  const p = parisParts(input instanceof Date ? input : new Date(input));
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

export function parisMonthString(input) {
  return parisDateString(input).slice(0, 7);
}

export function parisDayInfo(input) {
  const p = parisParts(input instanceof Date ? input : new Date(input));
  return { date: parisDateString(input), day: p.day, weekday: p.weekday, year: p.year, month: p.month };
}

export function assertMonth(month) {
  if (!MONTH_RE.test(month)) throw new Error(`Invalid month "${month}", expected YYYY-MM`);
  return month;
}

export function previousMonth(month) {
  assertMonth(month);
  const [y, m] = month.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

export function nextMonth(month) {
  assertMonth(month);
  const [y, m] = month.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

/** 月份在 Paris 时区的 [startMs, endMs) 区间。 */
export function parisMonthRange(month) {
  assertMonth(month);
  const [y, m] = month.split("-").map(Number);
  const [ny, nm] = nextMonth(month).split("-").map(Number);
  return { startMs: parisLocalToUtcMs(y, m, 1), endMs: parisLocalToUtcMs(ny, nm, 1) };
}

const MAX_CUTOFF_DAY = 27; // 留出 +1 天余量，保证每个月都存在该日期

/**
 * 统计周期的 Paris 时区 [startMs, endMs) 区间。
 * cutoffDay = 0：自然月；cutoffDay = 25："2026-10" 表示 10 月 25 日 00:00 到 11 月 25 日 00:00。
 * 周期以起始月份命名。
 */
export function cycleRange(month, cutoffDay = 0) {
  if (!Number.isInteger(cutoffDay) || cutoffDay < 0 || cutoffDay > MAX_CUTOFF_DAY) {
    throw new Error(`Invalid cutoffDay "${cutoffDay}", expected an integer 0-${MAX_CUTOFF_DAY}`);
  }
  if (cutoffDay === 0) return parisMonthRange(month);
  assertMonth(month);
  const [y, m] = month.split("-").map(Number);
  const [ny, nm] = nextMonth(month).split("-").map(Number);
  return { startMs: parisLocalToUtcMs(y, m, cutoffDay), endMs: parisLocalToUtcMs(ny, nm, cutoffDay) };
}

/** 项目统计周期：每月 25 日 00:00 到下月 25 日 00:00（Paris），以起始月命名。 */
export const CYCLE_CUTOFF_DAY = 25;

/** 某个时刻属于哪个统计周期（以周期起始月命名）。cutoffDay = 0 时就是自然月。 */
export function cycleMonthOf(input, cutoffDay = 0) {
  const date = input instanceof Date ? input : new Date(input);
  const month = parisMonthString(date);
  return cutoffDay > 0 && parisDayInfo(date).day < cutoffDay ? previousMonth(month) : month;
}

/** 刚结束的那个统计周期（以起始月命名）。 */
export function lastCompletedCycle(nowMs, cutoffDay = 0) {
  return previousMonth(cycleMonthOf(nowMs, cutoffDay));
}

const pad2 = (n) => String(n).padStart(2, "0");

/** 统计周期的可读标签，例如 2026/10/25-2026/11/25；自然月为 2026/10/01-2026/10/31。 */
export function cycleLabel(month, cutoffDay = 0) {
  const [y, m] = month.split("-").map(Number);
  if (cutoffDay === 0) return `${y}/${pad2(m)}/01-${y}/${pad2(m)}/${pad2(daysInMonth(month))}`;
  const [ny, nm] = nextMonth(month).split("-").map(Number);
  return `${y}/${pad2(m)}/${pad2(cutoffDay)}-${ny}/${pad2(nm)}/${pad2(cutoffDay)}`;
}

export function daysInMonth(month) {
  assertMonth(month);
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** 当天是否为该月最后一个工作日（周一到周五）。 */
export function isLastWorkdayOfMonth(dateString) {
  const [y, m, d] = dateString.split("-").map(Number);
  const total = daysInMonth(`${y}-${String(m).padStart(2, "0")}`);
  for (let day = total; day >= 1; day -= 1) {
    const wd = new Date(Date.UTC(y, m - 1, day)).getUTCDay();
    if (wd >= 1 && wd <= 5) return day === d;
  }
  return false;
}
