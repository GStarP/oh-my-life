-- 仅用于初始化待办空库。连接初始化由调用方负责。
BEGIN;

-- created_at、completed_at 以固定 UTC+8 写入 YYYY-MM-DD HH:MM:SS。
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

PRAGMA user_version = 1;
COMMIT;
