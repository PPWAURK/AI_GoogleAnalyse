# ZHAO Google Reviews Intelligence — PROJECT.md

> 版本：v1.0 · 日期：2026-10-30 · 状态：项目规划 / MVP
>
> 核心约束：**业务数据主要保存在 Lark Base（飞书多维表格），不以 PostgreSQL 作为 MVP 主数据仓库。**

## 1. 项目目标

为 ZHAO 旗下各门店建立一套 **混合半自动 Agent 工作流**，每月自动/半自动收集 Google Maps 评论数据，计算新增评论与增长情况，利用 AI 分析评论内容及可能原因，生成图表和门店改进建议，并推送至 Lark。

具体回答：
1. 每家门店当月 Google 评论**累计数量**、**当月新增数量**、**平均星级**是多少？
2. 环比增长多少？哪些门店增长快、增长慢或出现异常？
3. 顾客评论中正面/负面主题有哪些？增长变化可能与什么经营因素有关？
4. 哪些原因已得到证据支持，哪些仅为 AI 假设、需要店长确认？
5. 如何让总部每月方便查看图表、门店排名及改进任务？

## 2. MVP 范围

- 覆盖所有已登记门店；允许不同门店采用自动采集或人工录入。
- 每日同步可授权门店的评论，至少每月保存一次总数快照。
- Lark Base 作为 MVP 运营数据中心，支持可视化视图、筛选与人工修正。
- n8n 负责编排和同步；AI 仅生成分类、原因假设、总结、建议。
- 月报由 Lark 消息推送，必要时人工审核后发布。
- MVP 不做自动公开回复 Google 评论，不做评论刷量与营销诱导。

## 3. 架构

```mermaid
flowchart TD
    T[n8n Cron: Daily / Monthly] --> S[读取 Lark 门店配置]
    S --> G{是否具备 GBP API 权限?}
    G -->|是| A[Google Business Profile API]
    G -->|否| M[Lark Base 人工补录表]
    A --> N[数据标准化、去重、分页、重试]
    M --> N
    N --> L[(Lark Base: 门店/评论/快照/指标)]
    L --> Q[n8n 月度计算/校验]
    Q --> AI[AI Analysis Agent]
    AI --> R[Lark Base: AI 报告及证据]
    R --> H[总部/店长人工审核]
    H --> D[Lark Base Dashboard 或自建 Dashboard]
    H --> P[Lark 群通知与月报]
```

### 技术栈

- 编排：现有 **n8n**（自托管）。
- 业务数据：**Lark Base / 多维表格**；敏感访问令牌存 n8n Credentials，不写入 Base。
- 数据源：Google Business Profile API（获授权且接口适用时）、Lark 人工补录。
- AI：按成本选用云 API，输出结构化 JSON；可保留供应商可替换能力。
- 图表：第一阶段 Lark Base 图表/仪表盘；第二阶段可选 Next.js + 图表库。
- 报告：Lark 消息、Lark 文档（按权限条件）。
- 可选缓存/备份：本地加密备份文件或 PostgreSQL 只读镜像；**不作为 MVP 的权威数据源**。

## 4. Google 数据采集的重要限制

1. Google Business Profile API 需要合适的商家管理权限、项目与 API 配额/访问资格，不能假定所有门店均可访问。
2. Google 返回的当前评论总数不是过去每个月的累计历史；需要持续保存**月末快照**。
3. 通过现存评论的创建日期回溯历史新增量可能不完全准确，因为评论可能被删除、修改、隐藏或未被完整读取。
4. 对每月指标同时保留 **新增评论数（按创建日期）** 和 **净增加量（本月末累计 - 上月末累计）**；二者不一致需要标记。
5. 没有 API 权限的店由人员在 Google Maps 查看并填入 Lark，记录采集日期、采集人、截图/证据链接（在合规情况下）。不采用脆弱且可能违反平台条款的未经授权爬虫作为默认方案。
6. 评分与评论文本的保存、访问与保留周期应遵循 Google API 政策及 GDPR；具体可存字段和保留方式在接入前核查。

## 5. Lark Base 数据结构

创建一个 Base：`ZHAO | Google Reviews Intelligence`，内含以下 6 张表。

### 5.1 Stores（门店）

| 字段 | 类型 | 说明 |
|---|---|---|
| store_id | 文本（唯一业务键） | 如 ZHAO-001 |
| store_name | 文本 | 规范门店名称 |
| region | 单选 | 区域 |
| google_maps_url | URL | 对外 Maps 页面 |
| gbp_location_id | 文本 | 官方 API location identifier，若有 |
| collection_mode | 单选 | API / MANUAL |
| is_active | 复选框 | 是否纳入统计 |
| manager | 成员 | 店长 |
| reviewer | 成员 | 总部审核人 |

### 5.2 Review_Records（评论明细，API 授权场景）

| 字段 | 类型 | 说明 |
|---|---|---|
| review_key | 文本 | `${store_id}:${google_review_id}` 唯一业务键 |
| store_id | 关联/文本 | 关联门店 |
| google_review_id | 文本 | 来源评论 ID |
| rating | 数字 | 1—5 |
| created_at | 日期时间 | Google 创建时间 |
| updated_at | 日期时间 | 最近修改时间 |
| review_text | 长文本 | 仅在 Google 政策许可且确有必要时保存 |
| source | 单选 | GOOGLE_API |
| last_seen_at | 日期时间 | 最后观察到的时间 |
| classification | 单选/多选 | AI 分类（可选） |

> Lark Base 不具备数据库式唯一键约束：**n8n 必须在写入前按 review_key 查询并 Upsert**。评论量大时应注意 API 速率、记录规模、分页和批量操作限制；如超出 Base 容量应拆分归档。

### 5.3 Snapshots（快照）

| 字段 | 类型 | 说明 |
|---|---|---|
| snapshot_key | 文本 | `${store_id}:${YYYY-MM-DD}` |
| store_id | 关联/文本 | 门店 |
| observed_date | 日期 | 数据获取日期 |
| review_total | 数字 | Google 当前评论累计总数 |
| average_rating | 数字 | 平均星级 |
| source | 单选 | GOOGLE_API / MANUAL |
| captured_by | 成员/文本 | 人工采集者或 system |
| evidence_url | URL | 证据链接（可选） |
| capture_status | 单选 | OK / MISSING / NEED_REVIEW |

### 5.4 Monthly_Metrics（月度指标）

| 字段 | 类型 | 说明 |
|---|---|---|
| month_key | 文本 | `${store_id}:${YYYY-MM}` |
| store_id | 关联/文本 | 门店 |
| month | 月份文本 | YYYY-MM |
| start_total | 数字 | 上月末累计数量 |
| end_total | 数字 | 本月末累计数量 |
| net_growth | 数字 | end_total - start_total |
| new_reviews_by_date | 数字 | 以评论创建时间统计的新增，无法计算时留空 |
| growth_rate | 数字 | net_growth/start_total，分母为0时留空 |
| avg_rating_end | 数字 | 月末平均星级 |
| rating_delta | 数字 | 较上月底平均星级变化 |
| review_per_1000_orders | 数字 | 有 POS 数据时才计算 |
| data_quality | 单选 | COMPLETE / PARTIAL / MANUAL / MISSING |
| anomaly_note | 长文本 | 缺失、负增长、数据不一致原因 |

### 5.5 AI_Reports（AI 分析）

| 字段 | 类型 | 说明 |
|---|---|---|
| report_key | 文本 | `${store_id}:${YYYY-MM}` |
| store_id | 关联/文本 | 门店 |
| month | 文本 | YYYY-MM |
| summary | 长文本 | 月度总结 |
| positive_topics | 长文本/JSON 字符串 | 正面主题 |
| negative_topics | 长文本/JSON 字符串 | 负面主题 |
| verified_facts | 长文本/JSON | 有数据支持的事实 |
| hypotheses | 长文本/JSON | 待确认的原因猜测 |
| evidence_refs | 长文本/JSON | 支持的指标和评论引用 |
| recommendations | 长文本/JSON | 行动建议 |
| status | 单选 | DRAFT / REVIEW / APPROVED / REJECTED |
| reviewed_by | 成员 | 审核人 |
| reviewed_at | 日期 | 审核时间 |

### 5.6 Store_Events（运营事件/人工反馈）

| 字段 | 类型 | 说明 |
|---|---|---|
| event_id | 文本 | 唯一编号 |
| store_id | 关联/文本 | 门店 |
| event_date | 日期 | 日期 |
| event_type | 单选 | 培训/推广/营销/人员调整/装修/其他 |
| description | 长文本 | 店长补充说明 |
| evidence | URL/附件 | 可验证证据 |
| submitted_by | 成员 | 录入人 |

## 6. KPI 与计算规则

- 月末评论累计量：本月最后一个有效快照的 `review_total`；需记录实际采集日期，非月末时显示“非严格月末”。
- **评论净增长**：`end_total - start_total`，允许为负（删除、隐藏、数据校正等）。
- **净增长率**：`net_growth / start_total × 100%`；无基期时展示 N/A，不做除零。
- **按发布日期新增**：`created_at` 落在 `[月初, 下月初)` 的记录数；需要完整访问评论明细，可能与净增长不同。
- **平均星级变化**：`avg_rating_end - avg_rating_start`。
- **每千单评论量**：`当月新增评论数 / 当月订单数 × 1000`，需明确指标所用新增口径并保证 POS 数据与统计月份一致。
- **数据完整度**：有效采集门店数 / 应采集门店数。
- **异常**：快照缺失、累计数突然下降、API 与人工数据不一致、评论新增远高于订单增长等。
- 统一使用 `Europe/Paris` 作为月度归属时区；具体 Google 时间戳保留原始 UTC 以供审计。

## 7. n8n 工作流

### Workflow A — Daily Google Collector

1. Cron：每日低峰期执行。
2. Lark：读取 `Stores` 且 `is_active=true` 的记录。
3. Switch：`collection_mode`。
4. API 门店：通过 OAuth 调用 Google Business Profile 评论和统计接口；处理分页、429、重试及配额。
5. Code：字段标准化，计算 `review_key`，校验星级及时间。
6. Lark Base：按 `review_key` 做查询 + Upsert；按 `snapshot_key` 写快照。
7. 异常推送：单店采集失败写入错误日志并通知管理员，不影响其他门店。

### Workflow B — Manual Collection Reminder

1. 每月最后一个工作日及次月第一天，提醒无 API 权限门店负责人。
2. 店长打开 Lark Base 表单填写 Google 评论总数、平均评分、采集日期。
3. 总部核对明显异常值；按 `snapshot_key` 去重。

### Workflow C — Monthly KPI Aggregator

1. 每月 1 日运行；若关键快照缺失则进入 `PARTIAL`，允许补录后重跑。
2. 读取上月/本月快照，以及获授权门店的评论明细。
3. 计算 KPI；对快照差异/日期边界进行检查。
4. 按 `month_key` Upsert 到 `Monthly_Metrics`。
5. 可选关联订单量（POS export 已存在），计算每千单评论量。

### Workflow D — AI Monthly Analyst

1. 输入：门店月度指标、环比、评论主题样本、相关 `Store_Events`。
2. 提示词要求分离 **已验证事实 / 文本观察 / 原因假设**。
3. 输出 JSON：`summary, verified_facts[], topics[], hypotheses[], evidence_refs[], recommendations[], confidence`。
4. 结构校验：无数据时不得虚构评论、营业数据、营销活动或效果。
5. 写 `AI_Reports.status=REVIEW`；提醒总部与门店负责人确认。

### Workflow E — Approval & Publishing

1. 审核人在 Lark Base 标记 `APPROVED` 或退回。
2. 只将审核通过的 AI 结论标记为“正式月报”。
3. 生成月度门店排行榜、趋势图及改善任务汇总。
4. 发布到指定 Lark 群与 Dashboard；包含数据更新时间和数据质量标志。

## 8. AI Agent 分析原则与提示词

**系统提示词（简版）：**

> 你是 ZHAO 门店 Google 评论分析员。只能使用输入的月度指标、评论文本和已登记运营事件。先陈述可验证事实，再总结评论主题，最后提出需要验证的原因假设。不要把相关性描述为因果性。对缺失数据、样本过小或数据冲突进行醒目标注。输出 JSON 并包含每项结论的依据，不得捏造评论原文。建议应具体、可执行，并指明负责角色。

输入示例：

```json
{
  "store_id": "ZHAO-001",
  "month": "2026-10",
  "metrics": {"start_total": 500, "end_total": 535, "net_growth": 35, "previous_month_net_growth": 20},
  "review_samples": [],
  "store_events": [],
  "order_count": null,
  "data_quality": "PARTIAL"
}
```

输出示例（仅为格式说明）：

```json
{
  "summary": "本月评论净增长35条，上月为20条，新增增幅75%。",
  "verified_facts": ["本月评论累计量由500变为535。"],
  "topics": [],
  "hypotheses": [{"claim": "可能存在主动邀请评价或客流变化", "status": "UNVERIFIED", "needed_evidence": "店长活动记录及订单量"}],
  "evidence_refs": ["Monthly_Metrics:ZHAO-001:2026-10"],
  "recommendations": ["请店长确认本月是否有评论邀请活动。"],
  "confidence": "LOW"
}
```

## 9. Dashboard 与图表

MVP 首选 Lark Base 仪表盘；如需跨门店交互展示，再嵌入 ZHAO 内部 Next.js Web。

必备组件：
1. 指标卡片：所有门店评论累计总数、本月净新增、平均评分、数据覆盖率。
2. 折线图：最近 12 个月每店及合计评论净增长；可选择门店与区域。
3. 条形图：当月各店新增评论排行榜。
4. 表格：累计评论、净增长、环比、星级变动、数据质量、负责人。
5. AI 面板：正负面主题、待验证原因、改进建议和审核状态。
6. 未来可选：结合 POS 每千单评论数，避免单纯以店铺规模排名。

说明：初始演示只使用**明确标注的模拟数据**；真实数据未导入前不得把示例图表当成经营报告。

## 10. 安全、合规与可靠性

- n8n 使用专用 Lark 应用身份、最小化 Base 权限、限制可见范围；应用 Secret 与 Google Token 存在凭据管理，不写入表格。
- Google API 接入之前核对最新平台条款，尤其是评论内容储存、显示及删除要求。
- 减少存放评论者可识别信息，设置访问控制和数据保留期限，处理数据主体权利请求。
- Lark API 需分页、限流、指数退避；每次同步保存执行日志、失败门店、失败原因和重试状态。
- 每月导出 Lark Base 数据做受控备份，定期验证恢复方法。
- 不对 AI 内容自动执行高风险运营措施；店长和总部最终审核。

## 11. 开发计划

### Phase 0 — 准备（1–2 天）
- [ ] 汇总所有门店名称、Google Maps 链接、负责人。
- [ ] 确认哪些门店有 Google Business Profile 管理权限。
- [ ] 创建 Lark 自建应用，配置权限与 n8n 凭据。
- [ ] 建立 Base 六张表与字段。

### Phase 1 — 可用 MVP（3–5 天）
- [ ] 建立人工评论总量录入表单。
- [ ] n8n 每月采集提醒、数据校验和汇总。
- [ ] 月度增长计算及门店排行榜。
- [ ] Lark Base 初版仪表盘。
- [ ] 将第一份月报发到 Lark 测试群。

### Phase 2 — 官方 API 自动化（取决于审批进度）
- [ ] Google API 访问与 OAuth 配置。
- [ ] 拉取评论详情和汇总指标，支持分页、去重、重试。
- [ ] 按日维护快照并对账。
- [ ] 自动/人工混合采集状态监控。

### Phase 3 — AI 与经营洞察（3–5 天）
- [ ] 评论主题分类、正负面归纳。
- [ ] 结构化 AI 结论写入 Base。
- [ ] 店长填写运营事件，人工审核 AI 假设。
- [ ] 加入 POS 订单量关联与每千单评论量（如数据可得）。
- [ ] 月度洞察与异常通知。

### Phase 4 — 平台集成（可选）
- [ ] Next.js 图表页、权限控制、区域筛选。
- [ ] 月份对比、门店对比、评论主题下钻。
- [ ] 月报历史归档与导出。

## 12. 验收标准

- 100% 的在营门店在 Stores 登记，且有采集方式和负责人。
- 月报覆盖率可被准确计算；缺失门店会明确标记，而不是默认零增长。
- 采集流程支持重跑，不能重复累积同一条评论或快照。
- 支持展示各门店至少两个相邻月份的累计数、净增长和环比（无历史则标 N/A）。
- 所有 AI 原因结论含事实/假设标签及可追溯依据。
- 未审核的报告不会作为总部正式结论自动发布。
- 图表能展示真实来源标志和最新更新时间。

## 13. 成本预估

- Lark Base：如果现有套餐容量、API 限额和权限足够，MVP 可不增加订阅；具体以组织套餐限制为准。
- n8n：复用已有自托管实例；增加任务及日志需监控 CPU、RAM 和网络。
- Google Business Profile API：访问资格和配额需核实。
- AI API：小规模文本总结通常是低成本项；预算先预留约 1–10 欧元/月，按实际评论量测算。
- 最大成本往往是开发、权限申请、数据清洗以及月度人工核验。

## 14. 当前需确认

1. ZHAO 的 Google Business Profile 是否集中管理？哪些门店无管理权限？
2. Lark 应使用现有企业的哪个 Base、应用和群？
3. 评论保留范围：只存月度计数，还是也要合规保存评论明细供 AI 分析？
4. 可否提供 POS 每店每月订单数供标准化比较？
5. 总部与店长的审核权限和报表收件群分别是什么？

---

**首选落地路径：先做 Lark Base 人工录入 + n8n 月报 + 图表，再逐店接入官方 Google API，最后增加 AI Agent 分析。**
