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
