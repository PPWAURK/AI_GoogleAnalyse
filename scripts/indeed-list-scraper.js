// 在 employers.indeed.com/candidates（求职者名单页，已登录）里执行：翻页读出所有申请人，结果存进 localStorage.__list。
// 用法：先执行本文件全文，再执行 window.__scrapeStart()；用 window.__prog 看进度（{page,rows,done}）。
// 之后用 window.__sendChunks() 取出 localStorage.__list 分段交给本机转发服务（见 indeed-relay.mjs 的 /ingest-list）。
// 每行：{ id: Indeed 候选人编号, name, addr: 名单页上的地址行, applied: 申请日期原文, job: 申请职位, status }
window.__rowsOf = () => {
  const out = [];
  let incomplete = 0;
  for (const a of document.querySelectorAll('a[href*="candidates/view?id="]')) {
    let c = a;
    for (let i = 0; i < 8 && c && !/已申请的职位/.test(c.innerText || ''); i += 1) c = c.parentElement;
    const lines = ((c && c.innerText) || '').split('\n').map((s) => s.trim()).filter(Boolean);
    const id = (a.getAttribute('href').match(/id=([0-9a-f]+)/) || [])[1];
    const iApplied = lines.findIndex((l) => /^申请日期/.test(l));
    const iJob = lines.findIndex((l) => /^已申请的职位/.test(l));
    if (!id || iApplied < 0 || iJob < 0) { incomplete += 1; continue; }
    out.push({
      id,
      name: lines[0],
      addr: iApplied >= 3 ? lines[1] : '',
      status: iApplied > 1 ? lines[iApplied - 2] : '',
      applied: lines[iApplied].replace(/^申请日期[:：]\s*/, ''),
      job: lines[iJob + 1] || '',
    });
  }
  out.incomplete = incomplete;
  return out;
};
// 等页面渲染完整（每行都有申请日期和职位）后再读，避免读到半截的行
window.__rowsStable = async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let rows = window.__rowsOf();
  for (let t = 0; t < 20 && (rows.incomplete > 0 || rows.length === 0); t += 1) {
    await sleep(300);
    rows = window.__rowsOf();
  }
  return rows;
};
window.__scrapeStart = (maxPages = 80) => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const total = () => {
    const m = document.body.innerText.match(/显示第\s*(\d+)\s*-\s*(\d+)\s*项，共\s*(\d+)\s*项/);
    return m ? { to: +m[2], of: +m[3] } : null;
  };
  window.__prog = { page: 0, rows: 0, done: false };
  window.__scrapeP = (async () => {
    const all = [];
    const seen = new Set();
    for (let p = 0; p < maxPages; p += 1) {
      const rows = await window.__rowsStable();
      for (const r of rows) if (!seen.has(r.id)) { seen.add(r.id); all.push(r); }
      window.__prog = { page: p + 1, rows: all.length, done: false };
      const tt = total();
      if (tt && tt.to >= tt.of) break;
      let next = null;
      for (let t = 0; t < 30 && !next; t += 1) {
        next = [...document.querySelectorAll('button')].find((b) => (b.innerText || '').trim() === '下一页' && !b.disabled);
        if (!next) await sleep(300);
      }
      if (!next) break;
      const first = rows[0] && rows[0].id;
      next.click();
      for (let t = 0; t < 60; t += 1) {
        await sleep(300);
        const r2 = window.__rowsOf();
        if (r2[0] && r2[0].id !== first) break;
      }
    }
    localStorage.setItem('__list', JSON.stringify(all));
    window.__prog = { page: window.__prog.page, rows: all.length, done: true };
  })();
  return 'started';
};
// 取第 n 段（每段 120 行）并跳转到本机转发页提交；最后一段返回 'last'
window.__sendChunk = (n) => {
  const all = JSON.parse(localStorage.getItem('__list') || '[]');
  const chunk = all.slice(n * 120, (n + 1) * 120);
  if (chunk.length === 0) return 'empty';
  setTimeout(() => { location.href = 'http://localhost:8765/ingest-list#' + encodeURIComponent(JSON.stringify({ rows: chunk })); }, 50);
  return (n + 1) * 120 >= all.length ? 'last' : 'more';
};
