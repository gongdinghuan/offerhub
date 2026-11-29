# OfferHub 项目长期备忘

## 定位
招聘聚合网站首版：企业招聘 + 机关事业单位公招，聚合优先（不在站内投递，只跳转原渠道）。设计稿是唯一需求来源：`docs/superpowers/specs/2026-11-29-offerhub-design.md`。

## 技术约定（必须遵守）
- 零依赖：Node ≥24 内置 `http` + `node:sqlite`；前端原生 ES 模块 + 原生 CSS；测试用 `node:test`。不要引入框架或 npm 包。
- 代码风格：紧凑、长模板字符串拼接；服务端用 `answer(code,body)` 早返回；前端 `app.esc()` 转义一切插值。
- 安全基线已建立，改动时不得削弱：CSP、`nosniff`、JSON-only 写请求、同源 `Origin` 校验、HttpOnly+SameSite=Lax 会话、scrypt 密码、限流（`lib/throttle.mjs`）。
- 表结构：`initPersonal` 必须先于 `initCatalog`（`applyChanges` 依赖 `tracks` / `notifications` 表）。
- 种子 `data/catalog.json` 只在空库时自动写入；改种子后需 `node scripts/catalog.mjs import data/catalog.json` 重导入（幂等）。

## 运行
- 启动：`node server.mjs` → http://127.0.0.1:4173（无 watch，改代码要重启）。
- 测试：`npm test`（37 项）。
- 定时同步：服务内置调度器，默认每天 03:30（北京时间）刷新 Greenhouse/Lever；`OFFERHUB_SYNC_AT=HH:MM|off`。BOSS 快照与评价不在此范围内。
- 运维 CLI：`node scripts/catalog.mjs`（import / import-boss / sync / runs / pending / review / duplicates / match / reports / resolve / admin）。
- 网页后台：`#admin`，仅 `is_admin` 用户可见；授权用 `admin <用户名> on`。
- 新来源平台：boss-zp 连接器（BOSS 直聘）读当前页快照 → 后台「刷新与导入」粘贴，或 CLI `import-boss`。

## 环境事实
- Git Bash 默认 `node` 是 v22.22.2（`node:sqlite` 带实验性警告）；满足 `engines` 的 v24.19.0 在 WinGet 目录下，路径见 `2026-11-29.md`。
- 已接真实来源：Greenhouse（Zenni Optical、Scopely）、Lever（Veeva 上海）。国内平台无公开接口，是设计稿里的首要待验证假设。

## 明确的遗留项（下一轮候选）
1. BOSS 直聘的每日自动采集：需要能访问 boss-zp 的定时任务；服务端调度器覆盖不到它。
2. 评价（评论）无外部来源，只有投稿 + 授权导入。
3. 公招公告批量录入 / 附件岗位表解析。
4. BOSS 直聘数据对外发布前的平台授权确认。
5. 限流与刷新互斥都是进程内的，多进程部署要换共享存储；后台操作二次验证。
6. 设计稿的 9 人可用性测试。
