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

PRAGMA user_version = 1;
COMMIT;
