---
name: oh-my-life
description: 查询、分析或修改 Oh My Life 云端 SQLite 中的待办、生活记录、记账、类型模板与记账分类。仅处理数据库，不操作图片。
---

## 操作边界

- 遵守[顺序使用约定](../../docs/sqlite-sync.md#使用前提与保证)。每次任务使用独立临时目录，只访问[存储布局](../../docs/架构.md#数据与同步)中的数据库对象：待办位于 `data/todos.sqlite`（`todos`、`todo_subtasks`），生活记录与记账位于 `data/database.sqlite`（`records`、`record_templates`、`record_images`、`bill_categories`、`bills`）。仅拉取和发布本次任务涉及的库。客户端尚未上传的修改不可见。
- 不列举、读取、上传或删除原图，不改动 `record_images`。可修改带图记录的文字，禁止通过删除、替换记录等方式间接改变图片引用。涉及图片的部分留给客户端处理。

## 操作流程

1. 读取[待办表结构](../../packages/life/todos.sql)、[记录与记账表结构](../../packages/life/schema.sql)和[业务读写规则](../../docs/life.md)，按[快照约定](../../docs/sqlite-sync.md#快照约定)收发对应数据库。使用环境中的桶地址 `R2_URL`、`R2_KEY_ID` 和 `R2_KEY_SECRET`，自行选择 S3 兼容工具，不输出凭证。
2. 拉取并校验最新快照。对象不存在或校验失败时停止。保留原快照。只读任务查询临时副本后结束。
3. **每个写连接都要先开启外键。** 在 `BEGIN` 前按[连接初始化规则](../../docs/sqlite-sync.md#连接生命周期)执行 `PRAGMA foreign_keys = ON;`，再用同一连接查询 `PRAGMA foreign_keys;`，未返回 `1` 就停止写入。重连或另起 SQLite 命令后必须重新执行。
4. 在临时副本的事务中直接执行 SQL 修改数据。提交前确认 `PRAGMA foreign_key_check;` 返回零行，且 `record_images` 全部行与原快照一致，否则回滚。仅在有修改时按[上传流程](../../docs/sqlite-sync.md#上传)发布。
5. 发布结果不明时保留临时副本，重新核对云端快照后再决定是否重试。向用户说明哪些修改已发布。
