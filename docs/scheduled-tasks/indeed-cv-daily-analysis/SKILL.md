---
name: indeed-cv-daily-analysis
description: 每天从 Indeed 候选人列表页读出全部申请人，补进 Lark，再读新候选人的 CV 交给 n8n 分析
---

任务：同步 Indeed 候选人名单到 Lark，并分析新候选人的 CV。用中文简短汇报结果。

背景：Indeed 申请量大时会把通知邮件合并，邮件里拿不全人。所以现在改成从已登录 Indeed 的 Chrome 里的「候选人列表页」读全部申请人。所有命令都在 /Users/shihongwang/Documents/AI_GoogleAnalyse 下运行。

第一部分：同步名单
1. Bash：mkdir -p ~/.claude/indeed-run && rm -f ~/.claude/indeed-run/indeed-list.jsonl ；然后后台启动转发服务（run_in_background）：cd /Users/shihongwang/Documents/AI_GoogleAnalyse && INDEED_RUN_DIR=$HOME/.claude/indeed-run node --env-file=.env scripts/indeed-relay.mjs ；用 curl -s http://127.0.0.1:8765/status 确认在线。
2. 用 ToolSearch 一次性加载 Chrome 工具：select:mcp__claude-in-chrome__tabs_context_mcp,mcp__claude-in-chrome__tabs_create_mcp,mcp__claude-in-chrome__navigate,mcp__claude-in-chrome__javascript_tool,mcp__claude-in-chrome__tabs_close_mcp,mcp__claude-in-chrome__browser_batch,mcp__claude-in-chrome__computer 。新开一个标签页（只用这一个）。
3. navigate 到 https://employers.indeed.com/candidates （必须用这个不带参数的网址，它会从第 1 页开始）。等 6 秒。如果页面是登录页或读不到候选人，立即停止并汇报「需要重新登录 Indeed（employers.indeed.com）」，不要输入任何密码。
4. 读取 scripts/indeed-list-scraper.js 的全文，用 javascript_tool 执行，然后再执行 window.__scrapeStart() 。每隔约 10 秒（用 computer wait）执行 JSON.stringify(window.__prog) 查看进度，直到 done 为 true（共约 36 页，约 1.5 分钟）。读到的行数应接近页面顶部显示的「所有申请」总数（差 1~2 个可接受）。
5. 分段发送：对 n = 0,1,2,… 重复：先 navigate 回 https://employers.indeed.com/candidates 并等 4 秒，再执行 window.__sendChunk=(n)=>{const all=JSON.parse(localStorage.getItem('__list')||'[]');const chunk=all.slice(n*120,(n+1)*120);if(chunk.length===0)return 'empty';setTimeout(()=>{location.href='http://localhost:8765/ingest-list#'+encodeURIComponent(JSON.stringify({rows:chunk}))},50);return (n+1)*120>=all.length?'last':'more'};window.__sendChunk(n) ，等 3 秒；返回 'last' 时结束。
6. Bash：wc -l ~/.claude/indeed-run/indeed-list.jsonl 确认行数，然后 node --env-file=.env scripts/indeed-sync.mjs ~/.claude/indeed-run/indeed-list.jsonl ，记录输出里的 create（新建）和 link（补编号）数。

第二部分：分析新候选人的 CV
7. Bash：node --env-file=.env scripts/indeed-pending.mjs ~/.claude/indeed-run/indeed-queue.json --max 150 。输出 {"pending":N,"queued":M}。M 为 0 则跳到收尾。注意转发服务读的是启动时的队列，所以现在要先 pkill -f indeed-relay.mjs，再按步骤 1 的命令重新后台启动它（这次不要删除 indeed-list.jsonl），curl 确认在线。
8. 对队列里第 n 位（n 从 0 开始）：navigate 到 http://localhost:8765/go/n （会跳到候选人页），等 3 秒，然后用 javascript_tool 执行读取脚本。第一位：读取 scripts/indeed-extractor.js 全文，把其中最后的 ";window.__x()" 替换成 ";localStorage.setItem('__xsrc',window.__x.toString());window.__x()" 后执行。之后每一位只需执行：window.__x=eval('('+localStorage.getItem('__xsrc')+')');window.__x() 。执行后等 3 秒（脚本会自动跳转到转发页提交）。用 browser_batch 一次处理 8 位（navigate、wait、javascript_tool、wait 依次排好）。每处理约 40 位用 curl -s http://127.0.0.1:8765/status 看 done/failed。遇到 Indeed 登录页，或连续 3 位读不到内容：停止并汇报需要重新登录。
9. 全部处理完后：curl -s http://127.0.0.1:8765/status ；对 failed 的重试一次。

收尾：pkill -f indeed-relay.mjs ；关闭你开的标签页。汇报：名单读到多少行、新建多少、补编号多少、队列多少、成功多少、失败的姓名和原因。不要修改任何其他文件，不要提交 git，不要改 n8n 工作流。不要在回复中输出 .env 里的任何密钥。