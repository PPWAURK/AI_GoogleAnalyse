// 频繁跳槽规则：一年（12 个月）内开始了 4 份及以上不同雇主的工作 → 标记。
// 此函数的逻辑同样粘贴在 n8n 工作流的代码节点里（CV 与 Indeed 分析两个工作流）；改这里时要同步。
const MONTHS_WINDOW = 12;
const MIN_JOBS = 4;

export function jobHoppingCheck(jobs) {
  if (!Array.isArray(jobs)) return { flag: false, detail: "" };
  const seen = new Set();
  const starts = [];
  for (const j of jobs) {
    const m = /^(\d{4})-(\d{2})$/.exec(String((j && j.start) || "").trim());
    if (!m) continue;
    const month = Number(m[1]) * 12 + Number(m[2]);
    const employer = String((j && j.employer) || "").trim().toLowerCase();
    const key = employer + "|" + (employer ? "" : month);
    if (seen.has(key)) continue;
    seen.add(key);
    starts.push({ month, employer: String((j && j.employer) || "?").trim(), start: m[0] });
  }
  starts.sort((a, b) => a.month - b.month);
  for (let i = 0; i + MIN_JOBS - 1 < starts.length; i += 1) {
    const group = starts.slice(i, i + MIN_JOBS);
    if (group[group.length - 1].month - group[0].month <= MONTHS_WINDOW) {
      const names = group.map((g) => `${g.employer} (${g.start})`).join(", ");
      return { flag: true, detail: `${MIN_JOBS} emplois commencés en 12 mois : ${names}` };
    }
  }
  return { flag: false, detail: "" };
}
