# Lark Base 建表说明

Base 名称：`ZHAO | Google Reviews Intelligence`。字段定义以 [base-schema.json](base-schema.json) 为准，建表时字段名必须**完全一致**（区分大小写），n8n 工作流按字段名读写。

## 与 PROJECT.md 的差异

- `Stores.collection_mode` 从两个值改为三个：`GBP_API` / `PLACES_API` / `MANUAL`。无 GBP 管理权限的门店用 Places API 拿总数与星级，自动生成月末快照。
- `Stores` 新增 `place_id`、`last_sync_at`、`last_sync_status`，便于监控采集状态。
- `Snapshots.source` 增加 `PLACES_API`。
- `Monthly_Metrics` 新增 `start_snapshot_date` / `end_snapshot_date` / `computed_at`，用来标注“非严格月末”和重算时间。
- `Review_Records` 新增 `has_reply`。

## 建表步骤

1. 在 Lark 中新建 Base，按 6 张表逐一创建；关联字段（store_id）MVP 阶段统一用文本，避免 API 写入关联字段的额外复杂度。
2. 打开 Base 的 URL，形如 `https://xxx.larksuite.com/base/<app_token>?table=<table_id>&view=...`。记录 `app_token` 和每张表的 `table_id`，填入 n8n 各工作流的 `Config` 节点。
3. 在 Lark 开发者后台创建企业自建应用，开通权限 `bitable:app`（多维表格读写）与 `im:message`（可选，用于机器人）。把应用添加为该 Base 的协作者（可编辑）。
4. `Stores` 表至少录入：`store_id`、`store_name`、`collection_mode`、`is_active`，以及 `gbp_location_id`（GBP）或 `place_id`（Places）。
5. 为 `Snapshots` 表创建一个 Lark 表单视图供人工录入（Workflow B 的提醒消息会附上表单链接），表单字段：store_id、observed_date、review_total、average_rating、evidence_url；`source` 默认 MANUAL，`capture_status` 默认 NEED_REVIEW。

## Lark API 返回格式注意

`records/search` 接口返回的文本字段是分段数组 `[{"type":"text","text":"ZHAO-001"}]`，URL 字段是 `{"link":"...","text":"..."}`，日期是毫秒时间戳。工作流里的 `flattenLarkFields` 统一把它们拍平成普通值。
