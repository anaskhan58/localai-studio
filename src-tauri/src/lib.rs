//! Tauri command layer: the React frontend calls these via `invoke()` (see src/lib/backend.ts).
//! Streaming uses a Tauri v2 `Channel<ChatEvent>` passed from the frontend.
//! STATUS: written to mirror the verified Node dev bridge; NOT yet compiled on this machine
//! (Rust toolchain + MSVC Build Tools not installed). See PROGRESS.md.
mod db;
mod ollama;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::HashMap, sync::Mutex};
use tauri::{ipc::Channel, Manager, State};
use tokio_util::sync::CancellationToken;

struct AppState {
    http: reqwest::Client,
    db: Mutex<rusqlite::Connection>,
    active: Mutex<HashMap<String, CancellationToken>>,
}

#[derive(Serialize, Clone)]
#[serde(tag = "type", rename_all = "lowercase")]
enum ChatEvent {
    Token { text: String },
    Done { stats: ollama::Stats },
    Cancelled,
    Error { message: String },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChatRequest {
    request_id: String,
    conversation_id: i64,
    model: String,
    content: String,
    system: Option<String>,
    options: Value,
}

type R<T> = Result<T, String>;
fn e<E: ToString>(x: E) -> String { x.to_string() }

#[tauri::command]
async fn ollama_health(s: State<'_, AppState>) -> R<Value> {
    Ok(match ollama::get(&s.http, "/api/version").await {
        Ok(v) => json!({ "ok": true, "version": v["version"] }),
        Err(err) => json!({ "ok": false, "error": err }),
    })
}

#[tauri::command]
async fn list_models(s: State<'_, AppState>) -> R<Value> { Ok(ollama::get(&s.http, "/api/tags").await?["models"].clone()) }

#[tauri::command]
async fn running_models(s: State<'_, AppState>) -> R<Value> { Ok(ollama::get(&s.http, "/api/ps").await?["models"].clone()) }

#[tauri::command]
async fn load_model(s: State<'_, AppState>, model: String) -> R<Value> {
    let t = std::time::Instant::now();
    let r = ollama::post(&s.http, "/api/generate", json!({ "model": model, "keep_alive": "10m" })).await?;
    Ok(json!({ "load_ms": r["load_duration"].as_f64().unwrap_or(0.0) / 1e6, "wall_ms": t.elapsed().as_secs_f64() * 1000.0 }))
}

#[tauri::command]
async fn unload_model(s: State<'_, AppState>, model: String) -> R<Value> {
    ollama::post(&s.http, "/api/generate", json!({ "model": model, "keep_alive": 0 })).await
}

#[tauri::command]
fn list_conversations(s: State<'_, AppState>) -> R<Vec<db::Conversation>> { db::list_conversations(&s.db.lock().unwrap()).map_err(e) }

#[tauri::command]
fn create_conversation(s: State<'_, AppState>, title: String, model: String) -> R<db::Conversation> {
    db::create_conversation(&s.db.lock().unwrap(), &title, &model).map_err(e)
}

#[tauri::command]
fn rename_conversation(s: State<'_, AppState>, id: i64, title: String) -> R<()> { db::rename_conversation(&s.db.lock().unwrap(), id, &title).map_err(e) }

#[tauri::command]
fn delete_conversation(s: State<'_, AppState>, id: i64) -> R<()> { db::delete_conversation(&s.db.lock().unwrap(), id).map_err(e) }

#[tauri::command]
fn get_messages(s: State<'_, AppState>, conversation_id: i64) -> R<Vec<db::Message>> { db::get_messages(&s.db.lock().unwrap(), conversation_id).map_err(e) }

#[tauri::command]
fn cancel_chat(s: State<'_, AppState>, request_id: String) -> bool {
    s.active.lock().unwrap().get(&request_id).map(|t| t.cancel()).is_some()
}

/// Frontend -> IPC -> here -> Ollama /api/chat -> tokens streamed back through `on_event`.
#[tauri::command]
async fn chat_stream(s: State<'_, AppState>, req: ChatRequest, on_event: Channel<ChatEvent>) -> R<()> {
    let token = CancellationToken::new();
    s.active.lock().unwrap().insert(req.request_id.clone(), token.clone());
    let history = {
        let c = s.db.lock().unwrap();
        db::add_message(&c, req.conversation_id, "user", &req.content, None).map_err(e)?;
        db::get_messages(&c, req.conversation_id).map_err(e)?
    };
    let mut messages: Vec<ollama::ChatMessage> = Vec::new();
    if let Some(sys) = req.system.filter(|x| !x.is_empty()) { messages.push(ollama::ChatMessage { role: "system".into(), content: sys }); }
    messages.extend(history.into_iter().map(|m| ollama::ChatMessage { role: m.role, content: m.content }));

    let mut text = String::new();
    eprintln!("[chat_stream] request {} model={} messages={}", req.request_id, req.model, messages.len());
    let mut sent = 0usize;
    let result = ollama::chat_stream(&s.http, &req.model, messages, req.options, token.clone(), |t| {
        text.push_str(t);
        match on_event.send(ChatEvent::Token { text: t.to_string() }) {
            Ok(_) => sent += 1,
            Err(e) => eprintln!("[chat_stream] channel send failed: {e}"),
        }
    }).await;
    eprintln!("[chat_stream] request {} finished ok={} tokens_sent_to_ui={}", req.request_id, result.is_ok(), sent);
    s.active.lock().unwrap().remove(&req.request_id);
    let c = s.db.lock().unwrap();
    match result {
        Ok(stats) => {
            let _ = db::add_message(&c, req.conversation_id, "assistant", &text, Some(&serde_json::to_value(&stats).unwrap_or_default()));
            let _ = on_event.send(ChatEvent::Done { stats });
        }
        Err(err) if token.is_cancelled() => {
            if !text.is_empty() { let _ = db::add_message(&c, req.conversation_id, "assistant", &format!("{text}\n\n[generation cancelled]"), Some(&json!({"cancelled": true}))); }
            let _ = on_event.send(ChatEvent::Cancelled);
            let _ = err;
        }
        Err(err) => { let _ = on_event.send(ChatEvent::Error { message: err }); }
    }
    Ok(())
}

/// Lets the webview report JS errors to the terminal (debugging aid).
#[tauri::command]
fn frontend_log(level: String, message: String) {
    eprintln!("[webview:{level}] {message}");
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let conn = db::open(&dir.join("localai.db"))?;
            app.manage(AppState { http: reqwest::Client::new(), db: Mutex::new(conn), active: Mutex::new(HashMap::new()) });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            ollama_health, list_models, running_models, load_model, unload_model,
            list_conversations, create_conversation, rename_conversation, delete_conversation,
            get_messages, cancel_chat, chat_stream, frontend_log
        ])
        .run(tauri::generate_context!())
        .expect("error while running LocalAI Studio");
}
