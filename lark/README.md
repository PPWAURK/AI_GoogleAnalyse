# Lark Base 建表说明

Base 名称：`ZHAO | Google Reviews Intelligence`。字段定义以 [base-schema.json](base-schema.json) 为准，建表时字段名必须**完全一致**（区分大小写），n8n 工作流按字段名读写。

## 与 PROJECT.md 的差异

- `Stores.collection_mode` 从两个值改为三个：`GBP_API` / `PLACES_API` / `MANUAL`。无 GBP 管理权限的门店用 Places API 拿总数与星级，自动生成月末快照。
- `Stores` 新增 `place_id`、`last_sync_at`、`last_sync_status`，便于监控采集状态。
- `Snapshots.source` 增加 `PLACES_API`。
- `Monthly_Metrics` 新增 `start_snapshot_date` / `end_snapshot_date` / `computed_at`，用来标注“非严格月末”和重算时间。
- `Review_Records` 新增 `has_reply`。

## 建表步骤

1. 在 Lark 中新建一个空 Base，然后用脚本自动建 8 张表（见下方「用脚本建表」）；也可以按 8 张表手工逐一创建；关联字段（store_id）MVP 阶段统一用文本，避免 API 写入关联字段的额外复杂度。
2. 打开 Base 的 URL，形如 `https://xxx.larksuite.com/base/<app_token>?table=<table_id>&view=...`。记录 `app_token` 和每张表的 `table_id`，填入 n8n 各工作流的 `Config` 节点。
3. 在 Lark 开发者后台创建企业自建应用，开通权限 `bitable:app`（多维表格读写）与 `im:message`（可选，用于机器人）。把应用添加为该 Base 的协作者（可编辑）。
4. `Stores` 表至少录入：`store_id`、`store_name`、`collection_mode`、`is_active`，以及 `gbp_location_id`（GBP）或 `place_id`（Places）。
5. 为 `Snapshots` 表创建一个 Lark 表单视图供人工录入（Workflow B 的提醒消息会附上表单链接），表单字段：store_id、observed_date、review_total、average_rating、evidence_url；`source` 默认 MANUAL，`capture_status` 默认 NEED_REVIEW。

## Lark API 返回格式注意

`records/search` 接口返回的文本字段是分段数组 `[{"type":"text","text":"ZHAO-001"}]`，URL 字段是 `{"link":"...","text":"..."}`，日期是毫秒时间戳。工作流里的 `flattenLarkFields` 统一把它们拍平成普通值。


## 评分与差评跟进（P2 / P3）

- **统计周期**：Workflow C 默认按「25 日 00:00 到下月 25 日 00:00」（Europe/Paris）统计，周期以起始月命名，`2026-10` 即 10 月 25 日到 11 月 25 日；在 Config 节点把 `cutoffDay` 改成 0 可改回自然月。
- **Stores.monthly_review_target**：每店每月评论数要求（如 40 / 30 / 20），用于判断「评论达标」。
- **Store_Scorecard**（P2）：工作流写入 `new_reviews`、`negative_count`、`negative_rate`、`review_penalty`、`target_bonus`、`google_score`。差评指 3 星及以下。扣分规则：差评比例为 0 不扣，低于 5% 扣 1 分，5% 到 15% 扣 3 分，15% 及以上扣 5 分；评论数达标且 0 差评加 2 分。
- **案例得分**：`case_count` 由人工填写；`case_score`、`total_score` 请在 Lark 里建公式字段（`case_score` 参考 `MIN(3, case_count * 0.5)`，案例数不足 2 个时再扣 1 分，以公司制度为准）。工作流不会写这三个字段，也不会覆盖人工填写的值。
- **差评详情**（P3）：在 Review_Records 里建一个视图，筛选 `rating ≤ 3`，再按门店分组或为每店建一个视图。工作流同步 `review_text`（3 星及以下始终保留正文）、`reply_text`、`reply_updated_at`；店长手填 `status`（为空视为待处理）、`product`、`manager_note`，工作流不会覆盖。


## 用脚本建表

1. 手工新建一个空 Base，在 Base 右上角「分享」里把你的企业自建应用加为协作者（可编辑）。
2. 复制 `.env.example` 为 `.env`，填 `LARK_APP_ID`、`LARK_APP_SECRET`、`LARK_API_BASE`、`LARK_APP_TOKEN`（Base 地址里 `/base/` 后面那一段）。
3. 先预览，不联网：`npm run setup:lark:dry`。
4. 正式建表：`npm run setup:lark`。脚本只创建不存在的表，重复运行不会产生重复表，也不会修改已有表。
5. 脚本结束时会打印 `larkAppToken` 和各表 `table_id`，直接填进 n8n 的 Config 节点。
6. 脚本不会创建公式字段：`case_score` 和 `total_score` 会先建成数字字段，请在 Lark 里把它们改成公式。

## Review_Records 只存差评，Review_Daily 存每日计数

- **Review_Records** 只保存 3 星及以下的评论（含正文、商家回复），用于差评跟进。好评不入库。顾客把差评改成好评时，库里该行的星级会随之更新。
- **Review_Daily** 每店每天一行，记录当天新增评论总数和差评数，由工作流 A 每天从抓到的全部评论里算出并写入（只重算最近 `dailyWindowDays` 天，默认 70）。评分与月度指标的「周期内新增评论数」都从这张表累加。
- **首次回填历史**：把工作流 A Config 里的 `dailyWindowDays` 临时改成 400 左右，手动执行一次，再改回 70。
- 已建过表的话，重新运行 `npm run setup:lark` 即可补建 Review_Daily，已有的表不会被改动。
