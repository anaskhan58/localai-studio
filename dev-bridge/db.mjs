// SQLite persistence using Node's built-in node:sqlite (no native npm dependency).
// Schema mirrors src-tauri/src/db.rs so both backends share the same data model.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export function openDb(file) {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS conversations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      model TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('system','user','assistant')),
      content TEXT NOT NULL,
      stats TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, id);
  `);

  const now = () => Date.now();
  return {
    raw: db,
    listConversations: () =>
      db.prepare("SELECT * FROM conversations ORDER BY updated_at DESC").all(),
    createConversation: (title, model) => {
      const t = now();
      const r = db
        .prepare("INSERT INTO conversations (title, model, created_at, updated_at) VALUES (?,?,?,?)")
        .run(title, model, t, t);
      return db.prepare("SELECT * FROM conversations WHERE id = ?").get(Number(r.lastInsertRowid));
    },
    renameConversation: (id, title) =>
      db.prepare("UPDATE conversations SET title = ? WHERE id = ?").run(title, id),
    deleteConversation: (id) => db.prepare("DELETE FROM conversations WHERE id = ?").run(id),
    getMessages: (id) =>
      db
        .prepare("SELECT * FROM messages WHERE conversation_id = ? ORDER BY id")
        .all(id)
        .map((m) => ({ ...m, stats: m.stats ? JSON.parse(m.stats) : null })),
    addMessage: (conversationId, role, content, stats = null) => {
      const t = now();
      db.prepare(
        "INSERT INTO messages (conversation_id, role, content, stats, created_at) VALUES (?,?,?,?,?)"
      ).run(conversationId, role, content, stats ? JSON.stringify(stats) : null, t);
      db.prepare("UPDATE conversations SET updated_at = ? WHERE id = ?").run(t, conversationId);
    },
  };
}
