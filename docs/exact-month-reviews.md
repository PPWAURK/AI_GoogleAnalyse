# 精确整月评论导出

验收范围：13 家门店，2026 年 10 月 1 日 00:00（含）至 11 月 1 日 00:00（不含），Europe/Paris。

对应 UTC 区间为 `[2026-09-30T22:00:00Z, 2026-10-31T23:00:00Z)`，跨越夏令时结束。

**2026-11-02 更新**：用户确认 API 访问申请尚未获批。另已在工作账号的 Google Takeout 页面确认，商家资料产品支持导出“收到的评论及回复”JSON。可先走[Takeout 官方归档路线](takeout-reviews.md)，文件到手后核验日期字段与 13 家覆盖；尚未创建归档，也未取得整月精确评论。下述程序是等待 API 授权后的自动导出路径。

## 数据来源与完整性

- 使用 [Google 商家评论官方接口](https://developers.google.com/my-business/reference/rest/v4/accounts.locations.reviews/list)，不使用网页相对时间。
- 保留官方 `createTime`、`updateTime` 和 `comment` 原文；依据 `createTime` 归月，修改日期不替代发布日期。[字段定义](https://developers.google.com/my-business/reference/rest/v4/accounts.locations.reviews)
- 每店一直读取至 `nextPageToken` 消失，无 300 条上限；不按更新时间提前停止。
- 核对各页 `totalReviewCount` 是否一致、是否存在重复 ID、最终唯一 ID 数是否等于接口总数。任何问题均标记 INCOMPLETE。
- 只有 13 家全部通过才写出 `reviews.json`。失败只生成 `coverage.json` 并以非零状态结束，不把失败门店当零评论。
- 不导出评论者姓名或头像。无文字的纯星级评价保留空字符串，计入当月评价总数。

## 接入所需信息

1. 对 13 家已验证商家拥有合适的管理权限，并通过 Google Cloud 获得官方 API 访问资格。
2. OAuth 授权包含 `https://www.googleapis.com/auth/business.manage`。普通网页 Google 登录状态不等于 API 授权。
3. 在 `data/stores.json` 每家填入已核对对应门店的 `gbp_location_id`，格式为 `accounts/123/locations/456`。Google Maps 的 ftid 和 Places ID 都不能代替该资源名。
4. 在本机环境变量 `GBP_ACCESS_TOKEN` 中设置访问令牌。令牌不要发到聊天，也不要写入业务数据文件。可复用现有 n8n OAuth 配置流程，由用户完成授权。

运行：

```sh
npm run reviews:month -- 2026-10
```

每次运行生成独立目录 `data/monthly/2026-10/<运行时间>/`。`coverage.json` 记录时间范围、各店分页及数量核对情况；13 家通过后才有评论原文文件。

## “完整”的边界

这里核对的是**本次官方接口仍可返回、发布时间属于目标月的全部评论**。接口不是历史归档快照：不能据此承诺恢复已经删除或不再返回的评论，也不能恢复评论修改前的十月原文版本。若要求恢复十月当时曾出现过的所有内容，需要当时保存的合规历史归档。

Google 接口没有为本导出提供跨页原子快照。计数相等是核对条件，不是数学意义上的历史零遗漏证明；发现跨页变动会拒绝输出完整文件。
