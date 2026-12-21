-- 仅用于初始化空库。连接初始化由调用方负责。
BEGIN;

-- created_at、completed_at、occurred_at 以固定 UTC+8 写入 YYYY-MM-DD HH:MM:SS。
-- SQL 取当前时间用 datetime('now', '+8 hours')。due_at 按设备本地日历解释。
CREATE TABLE todos (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    title        TEXT NOT NULL,
    notes        TEXT NOT NULL DEFAULT '',
    importance   INTEGER NOT NULL DEFAULT 0,
    sort_order   INTEGER NOT NULL DEFAULT 0,
    due_at       TEXT,
    created_at   TEXT NOT NULL,
    completed_at TEXT
) STRICT;

CREATE TABLE todo_subtasks (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    todo_id   INTEGER NOT NULL REFERENCES todos(id) ON DELETE CASCADE,
    title     TEXT NOT NULL CHECK (length(trim(title)) > 0),
    completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
    position  INTEGER NOT NULL
) STRICT;
CREATE INDEX todo_subtasks_parent ON todo_subtasks(todo_id, position, id);

-- 记录独立保存类型和值。增删模板不改写记录。
CREATE TABLE records (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    occurred_at TEXT NOT NULL,
    type        TEXT NOT NULL DEFAULT '',
    name        TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    attributes  TEXT NOT NULL DEFAULT '{}'
                CHECK (json_valid(attributes) AND json_type(attributes) = 'object')
) STRICT;
CREATE INDEX records_time ON records(occurred_at DESC, id DESC);
CREATE INDEX records_by_type ON records(type, occurred_at DESC, id DESC);

CREATE TABLE record_templates (
    type       TEXT PRIMARY KEY,
    icon       TEXT NOT NULL,
    fields     TEXT NOT NULL DEFAULT '[]'
               CHECK (json_valid(fields) AND json_type(fields) = 'array'),
    created_at TEXT NOT NULL
) STRICT;

-- 摘要取自实际保存的文件。顺序只属于一条记录中的图片引用。
CREATE TABLE record_images (
    record_id INTEGER NOT NULL REFERENCES records(id) ON DELETE CASCADE,
    position  INTEGER NOT NULL,
    sha256    TEXT NOT NULL CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
    PRIMARY KEY (record_id, position)
) STRICT;
CREATE INDEX image_references ON record_images(sha256);

-- 记账分类（支出/收入各两级：parent_id 为 NULL 表示大类，非空表示子类）。
CREATE TABLE bill_categories (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    direction  TEXT NOT NULL CHECK (direction IN ('expense', 'income')),
    parent_id  INTEGER REFERENCES bill_categories(id),
    name       TEXT NOT NULL CHECK (length(trim(name)) > 0),
    icon       TEXT NOT NULL,
    created_at TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX bill_categories_top_name
    ON bill_categories(direction, name) WHERE parent_id IS NULL;
CREATE UNIQUE INDEX bill_categories_sub_name
    ON bill_categories(parent_id, name) WHERE parent_id IS NOT NULL;
CREATE INDEX bill_categories_parent ON bill_categories(parent_id, created_at, id);

-- 账单按整数分保存金额，category_id 指向大类或子类，收支方向由分类推导。
CREATE TABLE bills (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    occurred_at  TEXT NOT NULL,
    amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
    category_id  INTEGER NOT NULL REFERENCES bill_categories(id),
    note         TEXT NOT NULL DEFAULT ''
) STRICT;
CREATE INDEX bills_time ON bills(occurred_at DESC, id DESC);
CREATE INDEX bills_by_category ON bills(category_id, occurred_at DESC, id DESC);

PRAGMA user_version = 3;
COMMIT;
