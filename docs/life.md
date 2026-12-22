# life · 客户端业务逻辑与数据库

Android、Desktop 与 Agent 使用同一套表结构：[待办建库 SQL](../packages/life/todos.sql)（`todos.sqlite`）与[记录与记账建库 SQL](../packages/life/schema.sql)（`database.sqlite`）。原图独立存放，仅 `database.sqlite` 保存图片引用。设备偏好、凭证和[同步基线](sqlite-sync.md#如何判断变化)留在库外。

## 客户端接口

客户端通过 `createTodos(config)`（仅待办，供 Desktop 使用）或 `createLife(config)`（待办 + 记录 + 记账双库组合，供 Android 使用；`life/capacitor` 提供 `createAndroidLife`）创建实例，所有业务数据读写都经过 `life`。`life` 不向客户端暴露数据库连接或任意 SQL 接口。Agent 独立遵循 [Skill](../skills/oh-my-life/SKILL.md)。

[入口与类型](../packages/life/src/index.ts)直接导出 TypeScript。使用支持 `?raw` 文本导入的构建工具加载 [todos.sql](../packages/life/todos.sql) 与 [schema.sql](../packages/life/schema.sql)，建库和版本检查共用这两个文件。

```ts
const life = createAndroidLife({
  local_dir: 'life',
  bucket: { url: bucketURL, accessKeyId, secretAccessKey },
})
const todosOnly = createTodos({
  local_dir: 'todos',
  bucket: { url: bucketURL, accessKeyId, secretAccessKey },
  driver,
})
```

`local_dir` 沿用[副本标识](sqlite-sync.md#调用约定)，同时隔离本机原图目录。`bucket.url` 指向桶根地址。未连接时传 `bucket: null`。`prefix` 默认使用[正式存储布局](架构.md#数据与同步)，测试时另行指定。每个副本同时只使用一个实例。

| 入口 | 操作 | 职责 |
| --- | --- | --- |
| `life.todos` | `list()`、`create(input)`、`update(id, changes)`、`toggleSubtask(id, completed)`、`delete(id)`、`move(id, target)` | 计算截止状态、分组排序、移动结果与子待办维护。客户端将拖动手势转换为目标位置 |
| `life.records` | `list({ type, cursor, direction, month, limit })`、`months({ type })`、`save(record)`、`delete(id)` | 双向分页、按月定位与月度计数、模板匹配、属性校验和[图片引用](#图片引用) |
| `life.records.templates` | `list()`、`save(template)`、`delete(type)` | 校验类型和预置属性，按[类型模板规则](产品.md#类型模板)保存 |
| `life.records.images` | `get(sha256)` | 读取原图。客户端负责选图、解码和压缩，随记录提交处理后的图片 |
| `life.bills` | `list({ category, cursor, direction, month, limit })`、`months({ category })`、`save(bill)`、`delete(id)` | 双向分页、当日收支汇总、按月定位与月度计数、分类筛选及金额/外键校验 |
| `life.bills.categories` | `list()`、`save(category)`、`delete(id)` | 维护两级收支分类与引用计数；拒绝删除大类，删除子类时同事务将账单退回大类 |
| `life` | [手动同步](架构.md#android-手动同步) | 协调数据库、图片和业务访问，向客户端报告进度并请求冲突选择；提供 `configure(bucket)` 轮换配置、`reset(bucket)` 换源清理与只读 `verifyBucket(bucket, prefix)` 验证 |

- `todos.create({ title })` 返回新 ID。更新完成状态传 `{ completed: true }`。移动目标是 `'highest'` 或 `{ id, side: 'before' | 'after' }`。列表返回截止提示，跨时间边界时可用 `deadline(due_at, now)` 重算。
- 记录列表返回 `{ items, next, prev }`。默认向更早翻页（`direction: 'older'`），下一页传 `cursor: next`，按月定位传 `month: 'YYYY-MM'`（筛选 `occurred_at` 早于次月零点）；向更新翻页传 `direction: 'newer'` 和 `cursor: prev`，返回结果仍保持降序。`records.months({ type })` 按月降序返回当前筛选下有记录的 `{ month, count }`。保存返回记录 ID。`occurred_at` 可用 `nowAtEight()` 初始化。模板仅作录入帮填，不锁定类型和属性：新建时传 `editFields(undefined, template)` 预填字段，编辑时按类型原文匹配模板调用 `editFields(record.attributes, template)` 为同名选项属性附加建议值。
- 记录和模板按表单整体保存。记录无 ID 时新建，有 ID 时只更新对应记录。`images` 按最终顺序混排已有摘要和新图 `{ base64 }`，省略表示无图。`images.get` 返回原图 Base64，不带数据 URL 前缀。
- 模板输入用 `mode` 区分 `create` 和 `edit`。新建时同名报错，编辑时按原类型定位，只更新图标和预置属性。记录或模板的编辑目标已不存在时返回错误，避免重新创建已删除的数据。
- 账单列表返回 `{ items, days, next, prev }`，`days` 为当前页涉及日期在同筛选条件下的完整当日收支汇总（跨分页边界仍准确）。账单金额以正整数分（`amount_cents`）保存。

`createTodos().check()` 返回单个副本状态（本地空库与远端冲突时归一为 `remote_changed`，本地旧版返回 `needs_download`）；`createLife().check()` 并发检查 `todos` 与 `main` 两库并返回 `{ todos, main }`，通过 `combineSyncStatus()` 聚合为 `synced` / `local_changed` / `remote_changed` / `mixed` / `conflict`。`createLife().sync()` 依次同步两库并返回 `{ todos, main }`，仅冲突的库触发 `onConflict(scope)`；一库上传一库下载（`mixed`）时自动完成且不弹窗。数据库已安装但原图下载失败时，`PendingImages.remaining` 给出待下载数量。交互见[手动同步](产品.md#手动同步)。

## 数据变更通知

```ts
type Change = 'todos' | 'records' | 'records.templates' | 'bills' | 'bills.categories' | 'database'
subscribe(listener: (change: Change) => void): () => void
```

- `life.subscribe(listener)` 返回取消订阅函数。通知只携带类型，不保存历史，不依赖客户端框架。
- 本地业务操作成功提交后，按待办、记录或模板发送一次对应通知。图片引用随记录提交，只发 `records`。批量重排也只发一次。取消、回滚或未发生修改时不通知。
- 新工作库切换成功且可读取时发一次 `database`，无需等待图片下载。检查、上传和单独处理图片均不触发该通知。

## 七张表

| 表 | 一行表示 | 关键约定 |
| --- | --- | --- |
| `todos` | 一条待办 | 完成时写入 `completed_at`，取消时置为 NULL。保留重要度和排序值 |
| `todo_subtasks` | 一条单层子待办 | 外键关联 `todos` 并级联删除，`completed`（`0`/`1`）独立于父待办，按 `position` 升序排列 |
| `records` | 一次生活事件 | `type` 用于分类和筛选，空字符串表示未分类。`name` 是可自由填写的记录名称 |
| `record_templates` | 一种类型的录入模板 | 类型原文唯一，区分大小写。记录独立于模板，删除模板不影响历史记录 |
| `record_images` | 一张图片在某条记录中的位置 | 按记录和位置唯一，同一文件可以被多条记录引用 |
| `bill_categories` | 一个记账大类或子类 | `direction` 为 `expense`/`income`；`parent_id` 为 NULL 表示大类，非空指向大类（最多两级）。同方向大类唯一、同大类下子类唯一 |
| `bills` | 一笔收支账单 | `amount_cents` 为正整数分；`category_id` 外键关联 `bill_categories`，收支方向由分类推导 |

- 待办和记录插入时省略 `id`。SQLite 在同一库的同一张表内自动递增，不复用已提交后删除的编号。换库后不得沿用旧库的 ID 或分页游标。
- 时间格式和时区见[建库 SQL](../packages/life/schema.sql)。按记录日期统计时直接使用 `date(occurred_at)`，避免重复转换时区。
- 所有写入方（含外部工具）均须按[连接初始化规则](sqlite-sync.md#连接生命周期)开启并确认外键约束。

## 读写规则

首版在 `life` 内直接使用参数化 SQL，沿用 `sqlite-sync` 管理的连接。显式事务内的写入关闭单条语句的自动事务，用插件返回的 `changes` 和 `lastId` 判断写入结果。选型依据见 [Android 数据库访问验证](验证记录.md#android-数据库访问验证)。

SQLite 约束列类型、必填项、主外键、JSON 外层结构和作为文件名的 SHA-256 格式。业务值由写入方校验：客户端由 `life` 负责，Agent 直接执行 SQL 时遵守相同规则。写入前按[建库 SQL](../packages/life/schema.sql)检查时间格式和有效性。

### 待办

- 未完成项按 `importance DESC, sort_order ASC, created_at ASC, id ASC` 排列。拖动时在一个事务内按结果重排受影响组，排序值从 0 开始。
- 已完成项按 `completed_at DESC, id DESC` 排列。切换完成状态只更新 `completed_at`，交互见[待办](产品.md#待办)。
- 标题和重要度按[待办编辑规则](产品.md#列表与编辑)校验。截止字段 `due_at` 只接受 NULL、`YYYY-MM-DD` 或 `YYYY-MM-DD HH:MM`。按[截止提示](产品.md#截止提示)处理零点和清空操作，不能把仅日期当作当天零点。
- 子待办随 `todos.list()` 一并按 `position ASC, id ASC` 返回。`todos.update()` 传入 `subtasks` 时在同一事务内按最终顺序增量更新，去首尾空白并忽略空标题；`todos.toggleSubtask()` 仅更新单条子待办 `completed`，不修改父待办状态。删除父待办通过外键自动级联删除子待办。

### 记录与模板

- [时间线](产品.md#浏览与筛选)按 `occurred_at DESC, id DESC` 取数。向更早翻页增加条件 `(occurred_at, id) < (?, ?)`，按月定位增加 `occurred_at < 次月零点`；向更新翻页按 `occurred_at ASC, id ASC` 查询 `(occurred_at, id) > (?, ?)` 后反序返回。时间相同时用 ID 区分记录。按月汇总直接按 `substr(occurred_at, 1, 7)` 分组计数。
- `type` 可自由录入，预期不同取值较少。用 `records_by_type` 索引支持按类型浏览时间线，`name` 不建索引。
- 类型筛选先取 `SELECT DISTINCT type FROM records`，用 `trim().toLowerCase()` 比较输入与类型，得到匹配的原文。按原文集合过滤后再分页。没有匹配就返回空列表，空查询则省略筛选。这样可处理非 ASCII 字母，也无需维护额外的搜索字段。
- 编辑记录时按类型原文匹配模板。模板按 `created_at ASC, type ASC` 排列。修改模板保留创建时间，重建时写入新的创建时间。`icon` 保存[图标列表](../packages/life/src/templates.ts)中的名称。

`records.attributes` 使用 JSON 对象，属性名为键，值限字符串、数值或布尔值。选项按字符串保存。展示顺序见[记录属性](产品.md#记录属性)。

```json
{"地点":"公园","距离":0,"下雨":false}
```

`record_templates.fields` 按录入顺序保存属性定义。每项包含 `name` 和 `kind`，仅 `option` 使用 `options`。

```json
[
  {"name":"地点","kind":"option","options":["公园","河边"]},
  {"name":"距离","kind":"number"},
  {"name":"下雨","kind":"boolean"},
  {"name":"同行人","kind":"text"}
]
```

写入方按[类型模板规则](产品.md#类型模板)校验类型与图标，按[记录属性](产品.md#记录属性)校验内部字段、重名和空值。

### 记账与分类

- [账单列表](产品.md#记账列表与筛选)复用与生活记录相同的双向游标分页与按月汇总规则。分类筛选先匹配 `bill_categories.name`（`trim().toLowerCase()`）：命中大类时同时纳入其全部子类，命中子类时仅筛选该子类。每次分页查询同步返回当页涉及日期在同筛选条件下的完整当日收支汇总。
- 分类最多两级（`parent_id` 为 `NULL` 表示大类，非空必须指向同方向的已有大类），按 `created_at ASC, id ASC` 排列。同方向大类唯一、同大类下子类唯一。客户端不支持删除大类；删除子类时在同一事务内先将该子类下账单的 `category_id` 更新为对应 `parent_id`，再删除子类。
- 账单金额以正整数分（`amount_cents > 0`）保存，`occurred_at` 精确到分钟（编辑未改时间则保留原秒数）。

### 图片引用

- 按[图片导入规则](产品.md#图片)处理后，以最终文件字节的 SHA-256 定位原图。相同摘要复用已有文件。
- 先写好新文件，再在同一事务内保存记录和有序引用。`position` 从 0 连续编号。编辑时可按最终顺序重写该记录的引用。
- 删除记录自动级联删除其引用。编辑或删除事务成功后，按摘要查询剩余引用，只有失去最后一个引用的本地文件才可回收。同步时按[图片引用集合](架构.md#图片处理)清理。

## 初始化与版本

- 正式库由建库脚本初始化，后续按[结构升级](#结构升级)更新。[试验库](验证记录.md#业务库结构验证)即使版本号相同也不兼容。
- `life` 通过 `replica.getDatabase()` 获取工作库，遵循[连接生命周期](sqlite-sync.md#连接生命周期)。首次使用或[确认更换数据源](产品.md#通用)后，在空库执行一次 [schema.sql](../packages/life/schema.sql)。脚本自带事务。
- 客户端仅支持建库脚本中 `PRAGMA user_version` 指定的结构版本，不执行历史迁移。业务读写前检查本地版本，同步方法按[调用约定](sqlite-sync.md#调用约定)检查版本。版本过高提示升级应用，云端版本过低提示云端尚未升级，无法读取版本时报错。均不覆盖数据。

### 结构升级

1. 开发者先确保各端完成最后一次同步，暂停写入并备份云端快照。在副本上迁移数据、更新结构版本，核对业务数据、完整性和外键后按[快照约定](sqlite-sync.md#快照约定)发布，再更新客户端。
2. 新客户端发现本地版本过低时，暂停业务读写，直接[下载并切换到匹配版本](sqlite-sync.md#下载与换库)，不上传旧库。断网、缺少快照或校验失败时保留原库并提示重试，不用空库替代。成功后按[图片流程](架构.md#图片处理)恢复原图。
