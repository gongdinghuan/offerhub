# OfferHub

OfferHub 聚合企业岗位和事业单位招聘公告。求职者可搜索岗位、核对原文、查看相关评价、收藏并记录投递进度，投递和报名在原渠道完成。

## 本地运行

使用 Node.js 24 或以上版本，在项目根目录执行：

```sh
npm start
```

浏览器打开 [岗位发现](http://127.0.0.1:4173/)。数据保存在 `runtime/offerhub.sqlite`，可用 `OFFERHUB_DB` 指定其他数据库。服务默认每天北京时间 03:30 同步自动来源，也可设置 `OFFERHUB_SYNC_AT=HH:MM` 或 `off`。

## 数据来源

| 来源标识 | 采集范围与方式 |
| --- | --- |
| `zennioptical`、`scopely` | 读取 Greenhouse 公开招聘板，筛选中国相关岗位，提取原文中的职责与要求。 |
| `veeva` | 读取 Lever 上 Veeva 的上海岗位，保留原始薪酬币种和周期。 |
| `bosch-cn` | 分页读取 SmartRecruiters 的博世中国区岗位。每批最多补查 32 份详情，单条详情失败会保留已有正文，并在后续批次重试。 |
| `sh-public` | 增量读取上海市人社局招聘公告首页。正文有明确岗位名称和岗位代码表时拆成岗位，其他公告保留原文及可识别的附件链接。已人工拆分的公告会跳过。 |
| `boss` | 导入已获取的 BOSS 直聘职位快照。 |
| `partner-reviews` | 导入有使用授权的合作方评价快照。新增及修订的评价进入审核队列。 |

企业招聘板取得完整清单后，系统会关闭本次已消失的来源。公招首页滚动、BOSS 快照缺项都不触发下架。疑似同岗记录进入管理后台，由管理员核对后合并或单列。

## 同步与导入

```sh
node scripts/catalog.mjs sync
node scripts/catalog.mjs sync sh-public
node scripts/catalog.mjs runs
node scripts/catalog.mjs import-boss jobs.json
node scripts/catalog.mjs import-reviews reviews.json
```

评价文件的顶层包含 `sourceId`、`sourceName` 和 `reviews` 数组，每批最多 500 条。每条评价提供 `externalId`、`sourceUrl`（HTTPS 原文）、`jobId`、`company`、`city`、`category`、`type`（面试或在职）、`date` 和 `body`。单位、城市、岗位类别须与目录里的岗位一致。同一来源及外部编号用于识别重试和修订。

已注册的账号可由本机运维执行 `node scripts/catalog.mjs admin 用户名 on` 授予后台权限，在[刷新与导入](http://127.0.0.1:4173/#admin/feeds)核对来源状态、发起同步及导入文件。运行 `npm test` 验证采集和网站流程。
