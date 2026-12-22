# Oh My Life

本地优先的个人待办、生活记录与记账应用。Android 全功能离线读写，macOS 桌面端（Tauri）专管待办，手动与 Cloudflare R2 同步。Agent 直接用 SQL 操作云端数据库的临时副本。

## 能力概览

- **离线待办**：动态重要度分组、长按拖放排序、单层子待办与圆环进度展示、截止提醒与完成归档。
- **生活记录与类型模板**：自由录入与模板帮填（Lucide 英文图标、动态属性、移动端底部抽屉选择）、按类型筛选、固定日期顶栏与右侧按月跳转面板、双向跨页时间线、本地选图与 WebP 压缩/缩放预览。
- **记账与分类管理**：支出/收入两级分类（强 ID 关联、按大类名称自动配色、删子类自动归回大类）、按日分组流水与当日收支简况、内置计算键盘（`+`/`-` 与连续「再记」）、按分类筛选与按月跳转。
- **手动同步**：待办独立为 `data/todos.sqlite`，记录与记账保留在 `data/database.sqlite`（跨子应用不冲突）。Android 一键同步两库及图片，桌面端仅同步待办库；支持状态检查、按库冲突三选与双库轮换。
- **应用内更新**：基于 GitHub Releases 启动自动检查、红点提示、SHA-256 校验、后台下载与覆盖安装。
- **Agent 协同**：按 [SKILL.md](skills/oh-my-life/SKILL.md) 顺序拉取、校验并直接用 SQL 修改云端快照，不触碰图片。

## 构建与发版

- 按[运行环境说明](docs/验收.md#运行测试)安装依赖后，执行 `pnpm apk` 构建 Android 调试版 APK（输出在 `apps/android/android/app/build/outputs/apk/debug/app-debug.apk`），执行 `pnpm dmg` 构建 macOS 桌面端安装包（输出在 `apps/desktop/src-tauri/target/release/bundle/dmg/`）。
- 个人使用沿用本机 debug 签名，通过 GitHub Releases 同步发布 Android APK、macOS（Apple Silicon）DMG 及 `.sha256` 校验文件，后续同机编译 Android 包可直接覆盖安装；卸载应用会清除本地数据。

## 文档导航

- 了解功能与交互：[产品设计](docs/产品.md)
- 客户端开发：[架构与同步流程](docs/架构.md)、[设计系统](docs/设计系统.md)、[life 业务规则](docs/life.md)、[待办建库 SQL](packages/life/todos.sql)、[记录与记账建库 SQL](packages/life/schema.sql)、[sqlite-sync 整库同步](docs/sqlite-sync.md)
- 测试与验收：[验收清单](docs/验收.md)、[验证记录](docs/验证记录.md)
- Agent 操作入口：[SKILL.md](skills/oh-my-life/SKILL.md)（无需安装客户端依赖）
