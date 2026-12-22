use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use rusqlite::{params_from_iter, types::Value as SqlValue, types::ValueRef, Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Number, Value as JsonValue};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{Manager, State};

struct AppState {
    data_dir: PathBuf,
    dbs: Mutex<HashMap<String, Connection>>,
    kv_lock: Mutex<()>,
    http: reqwest::Client,
}

#[derive(Deserialize)]
struct HttpRequest {
    url: String,
    method: String,
    headers: Option<HashMap<String, String>>,
    data: Option<String>,
    text: Option<bool>,
}

#[derive(Serialize)]
struct HttpResponse {
    status: u16,
    headers: HashMap<String, String>,
    data: String,
}

#[derive(Serialize)]
struct RunResult {
    changes: usize,
    #[serde(rename = "lastId")]
    last_id: i64,
}

#[derive(Serialize)]
struct SnapshotResult {
    data: String,
    sha256: String,
}

fn validate_name(name: &str) -> Result<(), String> {
    if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
        return Err("Invalid database name".into());
    }
    Ok(())
}

fn db_path(data_dir: &Path, name: &str) -> PathBuf {
    data_dir.join("dbs").join(format!("{name}.sqlite"))
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

fn clear_slot(path: &Path) -> Result<(), String> {
    let base = path.to_string_lossy();
    for suffix in ["-wal", "-shm", "-journal", ""] {
        let target = PathBuf::from(format!("{base}{suffix}"));
        if target.exists() {
            fs::remove_file(&target).map_err(|e| format!("Failed to remove {}: {e}", target.display()))?;
        }
    }
    Ok(())
}

fn open_writable(path: &Path) -> Result<Connection, String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let conn = Connection::open(path).map_err(|e| e.to_string())?;
    conn.execute_batch("PRAGMA foreign_keys = ON;")
        .map_err(|e| e.to_string())?;
    let fk: i64 = conn
        .query_row("PRAGMA foreign_keys", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    if fk != 1 {
        return Err("Foreign keys disabled".into());
    }
    Ok(conn)
}

fn json_to_sql(value: JsonValue) -> SqlValue {
    match value {
        JsonValue::Null => SqlValue::Null,
        JsonValue::Bool(b) => SqlValue::Integer(if b { 1 } else { 0 }),
        JsonValue::Number(n) => {
            if let Some(i) = n.as_i64() {
                SqlValue::Integer(i)
            } else if let Some(f) = n.as_f64() {
                SqlValue::Real(f)
            } else {
                SqlValue::Null
            }
        }
        JsonValue::String(s) => SqlValue::Text(s),
        other => SqlValue::Text(other.to_string()),
    }
}

fn sql_to_json(value: ValueRef<'_>) -> JsonValue {
    match value {
        ValueRef::Null => JsonValue::Null,
        ValueRef::Integer(i) => JsonValue::Number(i.into()),
        ValueRef::Real(f) => Number::from_f64(f).map(JsonValue::Number).unwrap_or(JsonValue::Null),
        ValueRef::Text(bytes) => JsonValue::String(String::from_utf8_lossy(bytes).into_owned()),
        ValueRef::Blob(bytes) => JsonValue::String(BASE64.encode(bytes)),
    }
}

fn read_kv_map(data_dir: &Path) -> Result<HashMap<String, String>, String> {
    let path = data_dir.join("state.json");
    match fs::read_to_string(&path) {
        Ok(content) => serde_json::from_str(&content).map_err(|e| e.to_string()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(HashMap::new()),
        Err(e) => Err(e.to_string()),
    }
}

fn write_kv_map(data_dir: &Path, map: &HashMap<String, String>) -> Result<(), String> {
    fs::create_dir_all(data_dir).map_err(|e| e.to_string())?;
    let path = data_dir.join("state.json");
    let tmp = data_dir.join("state.json.tmp");
    let body = serde_json::to_string(map).map_err(|e| e.to_string())?;
    fs::write(&tmp, body).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn kv_get(state: State<'_, AppState>, key: String) -> Result<Option<String>, String> {
    let _guard = state.kv_lock.lock().map_err(|e| e.to_string())?;
    let map = read_kv_map(&state.data_dir)?;
    Ok(map.get(&key).cloned())
}

#[tauri::command]
fn kv_set(state: State<'_, AppState>, key: String, value: String) -> Result<(), String> {
    let _guard = state.kv_lock.lock().map_err(|e| e.to_string())?;
    let mut map = read_kv_map(&state.data_dir)?;
    map.insert(key, value);
    write_kv_map(&state.data_dir, &map)
}

#[tauri::command]
fn kv_remove(state: State<'_, AppState>, key: String) -> Result<(), String> {
    let _guard = state.kv_lock.lock().map_err(|e| e.to_string())?;
    let mut map = read_kv_map(&state.data_dir)?;
    map.remove(&key);
    write_kv_map(&state.data_dir, &map)
}

#[tauri::command]
async fn http_request(state: State<'_, AppState>, req: HttpRequest) -> Result<HttpResponse, String> {
    let method = reqwest::Method::from_bytes(req.method.as_bytes()).map_err(|e| e.to_string())?;
    let mut headers = HeaderMap::new();
    if let Some(map) = req.headers {
        for (k, v) in map {
            let name = HeaderName::from_bytes(k.as_bytes()).map_err(|e| e.to_string())?;
            let val = HeaderValue::from_str(&v).map_err(|e| e.to_string())?;
            headers.insert(name, val);
        }
    }
    let mut builder = state.http.request(method, &req.url).headers(headers);
    if let Some(b64) = req.data {
        let bytes = BASE64.decode(b64).map_err(|e| e.to_string())?;
        builder = builder.body(bytes);
    }
    let response = builder.send().await.map_err(|e| e.to_string())?;
    let status = response.status().as_u16();
    let mut out_headers = HashMap::new();
    for (k, v) in response.headers() {
        if let Ok(s) = v.to_str() {
            out_headers.insert(k.as_str().to_lowercase(), s.to_string());
        }
    }
    let bytes = response.bytes().await.map_err(|e| e.to_string())?;
    let data = if req.text.unwrap_or(false) {
        String::from_utf8_lossy(&bytes).into_owned()
    } else {
        BASE64.encode(&bytes)
    };
    Ok(HttpResponse {
        status,
        headers: out_headers,
        data,
    })
}

#[tauri::command]
fn db_exists(state: State<'_, AppState>, name: String) -> Result<bool, String> {
    validate_name(&name)?;
    Ok(db_path(&state.data_dir, &name).exists())
}

#[tauri::command]
fn db_open(state: State<'_, AppState>, name: String) -> Result<(), String> {
    validate_name(&name)?;
    let mut dbs = state.dbs.lock().map_err(|e| e.to_string())?;
    if dbs.contains_key(&name) {
        return Ok(());
    }
    let conn = open_writable(&db_path(&state.data_dir, &name))?;
    dbs.insert(name, conn);
    Ok(())
}

#[tauri::command]
fn db_close(state: State<'_, AppState>, name: String) -> Result<(), String> {
    validate_name(&name)?;
    let mut dbs = state.dbs.lock().map_err(|e| e.to_string())?;
    dbs.remove(&name);
    Ok(())
}

#[tauri::command]
fn db_is_tx_active(state: State<'_, AppState>, name: String) -> Result<bool, String> {
    validate_name(&name)?;
    let dbs = state.dbs.lock().map_err(|e| e.to_string())?;
    Ok(dbs.get(&name).map(|c| !c.is_autocommit()).unwrap_or(false))
}

#[tauri::command]
fn db_query(
    state: State<'_, AppState>,
    name: String,
    sql: String,
    params: Vec<JsonValue>,
) -> Result<Vec<Map<String, JsonValue>>, String> {
    validate_name(&name)?;
    let dbs = state.dbs.lock().map_err(|e| e.to_string())?;
    let conn = dbs.get(&name).ok_or_else(|| "Database not open".to_string())?;
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let col_names: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();
    let sql_params: Vec<SqlValue> = params.into_iter().map(json_to_sql).collect();
    let mut rows = stmt.query(params_from_iter(sql_params)).map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
        let mut obj = Map::with_capacity(col_names.len());
        for (i, col) in col_names.iter().enumerate() {
            let val = row.get_ref(i).map_err(|e| e.to_string())?;
            obj.insert(col.clone(), sql_to_json(val));
        }
        out.push(obj);
    }
    Ok(out)
}

#[tauri::command]
fn db_run(
    state: State<'_, AppState>,
    name: String,
    sql: String,
    params: Vec<JsonValue>,
) -> Result<RunResult, String> {
    validate_name(&name)?;
    let dbs = state.dbs.lock().map_err(|e| e.to_string())?;
    let conn = dbs.get(&name).ok_or_else(|| "Database not open".to_string())?;
    let sql_params: Vec<SqlValue> = params.into_iter().map(json_to_sql).collect();
    let changes = conn
        .execute(&sql, params_from_iter(sql_params))
        .map_err(|e| e.to_string())?;
    Ok(RunResult {
        changes,
        last_id: conn.last_insert_rowid(),
    })
}

#[tauri::command]
fn db_execute(state: State<'_, AppState>, name: String, sql: String) -> Result<(), String> {
    validate_name(&name)?;
    let dbs = state.dbs.lock().map_err(|e| e.to_string())?;
    let conn = dbs.get(&name).ok_or_else(|| "Database not open".to_string())?;
    conn.execute_batch(&sql).map_err(|e| e.to_string())
}

#[tauri::command]
fn db_snapshot(state: State<'_, AppState>, name: String, version: i64) -> Result<SnapshotResult, String> {
    validate_name(&name)?;
    let dbs = state.dbs.lock().map_err(|e| e.to_string())?;
    let conn = dbs.get(&name).ok_or_else(|| "Database not open".to_string())?;
    let uv: i64 = conn
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    if uv != version {
        return Err(format!("Local schema version {uv}, expected {version}"));
    }
    if !conn.is_autocommit() {
        return Err("Database transaction active".into());
    }
    let base = db_path(&state.data_dir, &name);
    let snap = PathBuf::from(format!("{}.snapshot", base.to_string_lossy()));
    if snap.exists() {
        fs::remove_file(&snap).map_err(|e| e.to_string())?;
    }
    let escaped = snap.to_string_lossy().replace('\'', "''");
    let vac_res = conn.execute_batch(&format!("VACUUM INTO '{escaped}';"));
    let read_res = vac_res
        .map_err(|e| e.to_string())
        .and_then(|_| fs::read(&snap).map_err(|e| e.to_string()));
    let _ = fs::remove_file(&snap);
    let bytes = read_res?;
    if bytes.is_empty() {
        return Err("Empty snapshot".into());
    }
    Ok(SnapshotResult {
        sha256: sha256_hex(&bytes),
        data: BASE64.encode(&bytes),
    })
}

#[tauri::command]
fn db_install(
    state: State<'_, AppState>,
    name: String,
    version: i64,
    data: String,
    sha256: String,
) -> Result<(), String> {
    validate_name(&name)?;
    let mut dbs = state.dbs.lock().map_err(|e| e.to_string())?;
    dbs.remove(&name);
    let path = db_path(&state.data_dir, &name);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    clear_slot(&path)?;
    let bytes = BASE64.decode(data).map_err(|e| e.to_string())?;
    fs::write(&path, &bytes).map_err(|e| e.to_string())?;
    let read_back = fs::read(&path).map_err(|e| e.to_string())?;
    if sha256_hex(&read_back) != sha256 {
        let _ = clear_slot(&path);
        return Err("Stored snapshot SHA-256 mismatch".into());
    }
    let check_res = (|| -> Result<(), String> {
        let reader = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|e| e.to_string())?;
        let uv: i64 = reader
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        if uv != version {
            return Err(format!("Snapshot schema version {uv}, expected {version}"));
        }
        let ic: String = reader
            .query_row("PRAGMA integrity_check", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        if ic != "ok" {
            return Err("Snapshot integrity check failed".into());
        }
        Ok(())
    })();
    if let Err(err) = check_res {
        let _ = clear_slot(&path);
        return Err(err);
    }
    let conn = open_writable(&path)?;
    dbs.insert(name, conn);
    Ok(())
}

#[tauri::command]
fn db_discard(state: State<'_, AppState>, name: String) -> Result<(), String> {
    validate_name(&name)?;
    let mut dbs = state.dbs.lock().map_err(|e| e.to_string())?;
    dbs.remove(&name);
    clear_slot(&db_path(&state.data_dir, &name))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
            fs::create_dir_all(&data_dir).map_err(|e| e.to_string())?;
            let http = reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(Duration::from_secs(15))
                .timeout(Duration::from_secs(60))
                .build()
                .map_err(|e| e.to_string())?;
            app.manage(AppState {
                data_dir,
                dbs: Mutex::new(HashMap::new()),
                kv_lock: Mutex::new(()),
                http,
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            kv_get,
            kv_set,
            kv_remove,
            http_request,
            db_exists,
            db_open,
            db_close,
            db_is_tx_active,
            db_query,
            db_run,
            db_execute,
            db_snapshot,
            db_install,
            db_discard,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sqlite_snapshot_install_and_kv_roundtrip() {
        let dir = std::env::temp_dir().join(format!("oml-desktop-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        // Atomic KV roundtrip
        let mut map = read_kv_map(&dir).unwrap();
        assert!(map.is_empty());
        map.insert("sync:todos".into(), "{\"active\":\"a\"}".into());
        write_kv_map(&dir, &map).unwrap();
        assert_eq!(read_kv_map(&dir).unwrap().get("sync:todos").unwrap(), "{\"active\":\"a\"}");

        // Open writable DB with foreign_keys = ON and run real todos.sql schema
        let path_a = db_path(&dir, "todos_a");
        let conn = open_writable(&path_a).unwrap();
        let todos_sql = include_str!("../../../../packages/life/todos.sql");
        conn.execute_batch(todos_sql).unwrap();

        // Foreign key enforcement
        assert!(conn
            .execute(
                "INSERT INTO todo_subtasks(todo_id, title, completed, position) VALUES(999, 'bad', 0, 0)",
                [],
            )
            .is_err());

        // Insert todo + subtask, verify VACUUM INTO snapshot and SHA-256
        conn.execute(
            "INSERT INTO todos(title, created_at) VALUES('桌面测试', '2026-12-22 10:00:00')",
            [],
        )
        .unwrap();
        let id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO todo_subtasks(todo_id, title, completed, position) VALUES(?1, '子任务', 1, 0)",
            [id],
        )
        .unwrap();

        let snap = dir.join("snap.sqlite");
        conn.execute_batch(&format!("VACUUM INTO '{}';", snap.to_string_lossy()))
            .unwrap();
        let bytes = fs::read(&snap).unwrap();
        let hash = sha256_hex(&bytes);
        drop(conn);

        // Reopen snapshot in read-only mode and verify version + integrity + data
        let reader = Connection::open_with_flags(&snap, OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
        let uv: i64 = reader.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        let ic: String = reader.query_row("PRAGMA integrity_check", [], |r| r.get(0)).unwrap();
        let title: String = reader.query_row("SELECT title FROM todos WHERE id = ?1", [id], |r| r.get(0)).unwrap();
        assert_eq!(uv, 1);
        assert_eq!(ic, "ok");
        assert_eq!(title, "桌面测试");
        assert_eq!(hash.len(), 64);

        let _ = fs::remove_dir_all(&dir);
    }
}
