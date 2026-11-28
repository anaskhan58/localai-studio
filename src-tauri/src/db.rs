//! SQLite persistence (same schema as dev-bridge/db.mjs).
use rusqlite::{params, Connection};
use serde::Serialize;
use serde_json::Value;

#[derive(Serialize)]
pub struct Conversation { pub id: i64, pub title: String, pub model: String, pub created_at: i64, pub updated_at: i64 }

#[derive(Serialize)]
pub struct Message { pub id: i64, pub role: String, pub content: String, pub stats: Option<Value> }

fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

pub fn open(path: &std::path::Path) -> rusqlite::Result<Connection> {
    let c = Connection::open(path)?;
    c.execute_batch(
        "PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
         CREATE TABLE IF NOT EXISTS conversations (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, model TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE, role TEXT NOT NULL CHECK (role IN ('system','user','assistant')), content TEXT NOT NULL, stats TEXT, created_at INTEGER NOT NULL);
         CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, id);",
    )?;
    Ok(c)
}

pub fn list_conversations(c: &Connection) -> rusqlite::Result<Vec<Conversation>> {
    let mut s = c.prepare("SELECT id,title,model,created_at,updated_at FROM conversations ORDER BY updated_at DESC")?;
    let rows = s.query_map([], |r| Ok(Conversation { id: r.get(0)?, title: r.get(1)?, model: r.get(2)?, created_at: r.get(3)?, updated_at: r.get(4)? }))?;
    rows.collect()
}

pub fn create_conversation(c: &Connection, title: &str, model: &str) -> rusqlite::Result<Conversation> {
    let t = now();
    c.execute("INSERT INTO conversations (title,model,created_at,updated_at) VALUES (?1,?2,?3,?3)", params![title, model, t])?;
    Ok(Conversation { id: c.last_insert_rowid(), title: title.into(), model: model.into(), created_at: t, updated_at: t })
}

pub fn rename_conversation(c: &Connection, id: i64, title: &str) -> rusqlite::Result<()> {
    c.execute("UPDATE conversations SET title=?1 WHERE id=?2", params![title, id]).map(|_| ())
}

pub fn delete_conversation(c: &Connection, id: i64) -> rusqlite::Result<()> {
    c.execute("DELETE FROM conversations WHERE id=?1", params![id]).map(|_| ())
}

pub fn get_messages(c: &Connection, id: i64) -> rusqlite::Result<Vec<Message>> {
    let mut s = c.prepare("SELECT id,role,content,stats FROM messages WHERE conversation_id=?1 ORDER BY id")?;
    let rows = s.query_map(params![id], |r| {
        let stats: Option<String> = r.get(3)?;
        Ok(Message { id: r.get(0)?, role: r.get(1)?, content: r.get(2)?, stats: stats.and_then(|s| serde_json::from_str(&s).ok()) })
    })?;
    rows.collect()
}

pub fn add_message(c: &Connection, conv: i64, role: &str, content: &str, stats: Option<&Value>) -> rusqlite::Result<()> {
    let t = now();
    c.execute(
        "INSERT INTO messages (conversation_id,role,content,stats,created_at) VALUES (?1,?2,?3,?4,?5)",
        params![conv, role, content, stats.map(|s| s.to_string()), t],
    )?;
    c.execute("UPDATE conversations SET updated_at=?1 WHERE id=?2", params![t, conv])?;
    Ok(())
}
