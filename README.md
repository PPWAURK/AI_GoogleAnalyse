# ZHAO Google Reviews Intelligence

按 [PROJECT.md](docs/PROJECT.md) 落地的 Phase 0/1/2 骨架：Lark Base 表结构、三个可直接导入的 n8n 工作流，以及工作流里 Code 节点的源码与单元测试。业务数据全部在 Lark Base，n8n 只做编排。

```
lark/        Base 表结构（base-schema.json 为准）与建表说明
n8n/         生成的 n8n 工作流 JSON（直接导入，勿手改）
src/lib      Lark 返回值拍平、Europe/Paris 时区工具
src/nodes    每个 Code 节点的逻辑，一个文件一个节点
scripts/     把 src/ 内联进 Code 节点并生成 n8n/*.json
tests/       node:test 单元测试（含对生成工作流的结构校验）
```

## 工作流一览

| 文件 | 触发 | 作用 |
|---|---|---|
| `A-daily-google-collector.json` | 每日 03:30 Paris | 读 Stores，按 `collection_mode` 分流：GBP_API 拉全部评论并 Upsert 到 Review_Records、写当日 Snapshot；PLACES_API 只拉总数与星级写 Snapshot；MANUAL 跳过。回写 `last_sync_at/last_sync_status`，失败或有新评论时推送 Lark 群 |
| `B-manual-collection-reminder.json` | 每日 09:00 Paris，仅在当月最后一个工作日和每月 1 日放行 | 列出 MANUAL 门店，推送录入提醒和表单链接 |
| `C-monthly-kpi-aggregator.json` | 每月 25 日 06:00 Paris | 按「25 日到下月 25 日」统计周期（`Config.cutoffDay`，0 = 自然月）读两端快照和周期内评论，计算净增长、增长率、按创建日期新增、星级变化、数据质量与异常说明，Upsert 到 Monthly_Metrics；再算 Store_Scorecard（差评扣分、评论达标加分），推送 Top 5、缺失门店和各店得分 |

工作流 A 单店失败不影响其他门店：HTTP 节点设为 `continueRegularOutput`，错误被标准化节点识别为 `FAILED` 并进入汇总通知。所有写入都按业务键（`review_key` / `snapshot_key` / `month_key`）先查后写，可以安全重跑。

## 部署步骤

### 1. Google 侧

1. 用门店 Business Profile 的 owner/manager 邮箱，在 Google Cloud 建项目，记下 Project Number。
2. 提交 GBP API 申请表（Application for Basic API Access）。配额从 0 QPM 变为 300 QPM 即表示通过。
3. 启用 `My Business Account Management API`、`My Business Business Information API`、`Google My Business API`（v4，评论接口仍在这里）。
4. 创建 OAuth 2.0 客户端（Web application），重定向 URI 填 n8n 的 Google OAuth 回调地址（n8n 凭据页面会显示）。
5. 在 n8n 新建凭据 **Google OAuth2 API**（通用型），Scope 填 `https://www.googleapis.com/auth/business.manage`，用管理员账号完成授权。
6. 查门店资源名，填入 Stores 表 `gbp_location_id`（形如 `accounts/1234/locations/5678`）：

```bash
# 需要先拿到 access token，例如从 n8n 凭据或 gcloud auth print-access-token
curl -H "Authorization: Bearer $TOKEN" https://mybusinessaccountmanagement.googleapis.com/v1/accounts
curl -H "Authorization: Bearer $TOKEN" "https://mybusinessbusinessinformation.googleapis.com/v1/accounts/ACCOUNT_ID/locations?readMask=name,title,storefrontAddress"
```

7. 无管理权限的门店：在 Cloud 项目启用 **Places API (New)**，创建 API Key 并限制到该 API；在 n8n 新建凭据 **Header Auth**，Name 填 `X-Goog-Api-Key`，Value 填 Key。Place ID 可用 Places Text Search 查出，填入 Stores 表 `place_id`。

### 2. Lark 侧

按 [lark/README.md](lark/README.md) 建 Base 和 8 张表，创建企业自建应用并加为 Base 协作者，建一个群自定义机器人拿到 Webhook。

### 3. n8n 侧

1. n8n 宿主机设置环境变量（见 [.env.example](.env.example)）：`LARK_APP_ID`、`LARK_APP_SECRET`、`LARK_NOTIFY_EMAIL`（通知私信发给谁，用 Lark 登录邮箱），并设置 `N8N_BLOCK_ENV_ACCESS_IN_NODE=false`。
2. 导入 `n8n/` 下三个 JSON（Workflows → Import from File）。
3. 每个工作流的 **Config** 节点填入 Base 的 `app_token` 和各表 `table_id`；B 的 `formUrl` 填 Snapshots 表单链接。
4. A 的 `GBP Reviews (paged)` 节点选择 Google OAuth2 凭据，`Places Details` 节点选择 Header Auth 凭据。
5. 先手动执行 A，确认 Review_Records 和 Snapshots 有数据；再手动执行 C（Config 的 `targetMonth` 可临时填 `2026-10` 之类重算某月）。
6. 全部确认后再激活三个工作流。

## 本地开发

```bash
npm test          # 单元测试 + 生成工作流的结构校验
npm run build     # 重新生成 n8n/*.json
npm run check     # 两者都跑
```

修改 Code 节点逻辑时只改 `src/`，然后 `npm run build`。`n8n/*.json` 是生成产物。

## 爬虫（SCRAPER 模式，GBP API 未获批时的替代）

> Google Maps 服务条款不允许自动抓取，账号和 IP 有被限制的风险。这是自行承担的选择，脚本按“尽量不惹事”设计：低频、串行、遇到验证码或限流立即中止，不做任何绕过。

**已用真实页面核对的结论（2026-10-30，未登录）**

- 无头浏览器拿到的是精简界面，没有 Reviews 页签，所以必须用**有界面**的 Chrome。
- 未登录时只能看到 5 条按相关性排序的评论，滚动不加载更多，排序功能需要登录。这和 Places API 给的一样，没有额外价值。
- 总评论数（各星级求和）和平均星级未登录也能读到，可靠。
- 普通 Chrome 登录后，已在 Saint-Germain-des-Près 门店验证按最新排序和滚动加载（10 → 20 条）。采集进程复用专用登录状态及完整历史采集仍待实测。选择器集中在 `src/scraper/selectors.js`。

**13 家门店已核对（2026-10-30）**：[门店地址、地图链接、评分和评论总数](docs/stores-2026-10-30.md)。本地清单在 `data/stores.json`，当日快照在 `data/snapshots/2026-10-30.json`，尚未写入 Lark。门店编号为按官网开店顺序暂编，接入现有 Stores 表时需先按地图链接匹配，避免创建重复门店。

**登录说明**：Google 会拒绝在自动化控制的浏览器里登录（提示“此浏览器或应用可能不安全”），脚本不会伪装或隐藏自动化标记。所以登录用的是完全普通的 Chrome，抓取时脚本才用同一配置目录启动 Chrome 并通过本机调试端口连接，沿用已保存的登录状态。登录完成后请关闭整个 Chrome，否则抓取时会提示调试端口或配置目录被占用。

**使用**

若之前开过自动化窗口，必须先关闭使用采集专用目录的 Chrome，再运行登录命令。Chrome 会把同一目录的新窗口转交给已有进程，已有进程的自动化标记也会保留。脚本现在会检查目录锁并在启动前提示，避免误用已有进程。关闭浏览器仅表示退出，不代表已成功登录；请在窗口内确认登录成功。

```bash
npm install
cp .env.example .env     # 填 Lark 相关变量，export 到当前 shell
npm run scrape:login     # 打开普通 Chrome，手动登录 Google（建议专用账号），关闭整个 Chrome 即保存
npm run scrape           # 抓所有 collection_mode=SCRAPER 的门店；npm run scrape -- ZHAO-001 只抓一家
```

Stores 表需填 `google_maps_url`。门店之间间隔 20 到 45 秒，每天一次即可。可用 macOS launchd 或 cron 定时，运行时需要机器未休眠且有桌面会话。

**定时运行（macOS launchd）**

```bash
npm run scrape:login                    # 1. 手动登录一次
cp .env.example .env && open -e .env    # 2. 填 Lark 变量
npm run scrape -- ZHAO-001              # 3. 手动抓一家，确认写入正常
scripts/launchd/install.sh 09:30        # 4. 安装每天 09:30 的定时任务
launchctl kickstart -k gui/$(id -u)/com.zhao.reviews-scraper   # 立即试跑
tail -f ~/Library/Logs/zhao-reviews-scraper.log                # 看日志
scripts/launchd/uninstall.sh            # 卸载
```

- 只在你登录桌面时运行；Mac 休眠错过的时间点，唤醒后会补跑一次。
- 项目在 `~/Documents` 下，macOS 首次可能弹出“允许访问文档文件夹”的授权，需要点允许；也可以把项目移到 `~/Projects` 避免。
- `.env` 含 Lark 密钥，安装脚本会把权限设为仅本人可读，该文件已在 `.gitignore` 中。

**数据口径**

- 评论时间只有“3 周前”这类相对时间，`created_at` 为近似值（`created_at_approx=true`）。`first_seen_at` 才是准确的首次发现时间。已存在的评论不会被改写时间。
- 不采集评论者姓名和头像；评论原文默认不保存。
- 样本不完整（未登录或排序失败）时，快照标记 `NEED_REVIEW`，月度指标会提示待核对。

## 计算口径

如需**13 家门店精确整月评论原文**，可先用[Takeout 官方归档](docs/takeout-reviews.md)取得文件后核验；当前已在工作账号确认支持收到的评论及回复 JSON，但尚未取得归档并验证日期和覆盖。API 获批后可使用[官方接口整月导出](docs/exact-month-reviews.md)：`npm run reviews:month -- 2026-10`。程序仅在 13 家分页及数量核对均通过后输出评论文件；需要单独的商家 API 授权和官方门店资源名。

- 月末累计数：该月在 Paris 时区内最后一个有效快照的 `review_total`；快照日期不在月末最后 3 天内时，`anomaly_note` 标“非严格月末”。
- 净增长 `net_growth = end_total - start_total`，允许为负；`growth_rate` 在无基期或基期为 0 时留空。
- `new_reviews_by_date` 只对 GBP_API 门店计算，按 Review_Records 的 `created_at` 落在 Paris 月份区间统计；与净增长不一致时在 `anomaly_note` 标注。
- `data_quality`：有本月与上月快照为 COMPLETE；本月快照来源 MANUAL 为 MANUAL；缺上月快照为 PARTIAL；本月无快照为 MISSING。

## 尚未实现

- Workflow D（AI 月度分析）与 E（审核发布）。
- `review_per_1000_orders`（需要 POS 订单数）。
- Review_Records 的 `review_text` 默认不保存（Config `keepReviewText=false`），接入 AI 分析前先确认 Google 政策与 GDPR 保留要求。
