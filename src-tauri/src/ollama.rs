//! Ollama REST client (mirror of dev-bridge/ollama.mjs).
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Instant;
use tokio_util::sync::CancellationToken;

pub const OLLAMA: &str = "http://127.0.0.1:11434";

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Stats {
    pub model: String,
    pub ttft_ms: Option<f64>,
    pub wall_ms: f64,
    pub load_ms: f64,
    pub prompt_tokens: u64,
    pub prompt_eval_ms: f64,
    pub output_tokens: u64,
    pub eval_ms: f64,
    pub total_ms: f64,
    pub tokens_per_sec: f64,
    pub prompt_tokens_per_sec: f64,
}

pub async fn get(client: &reqwest::Client, path: &str) -> Result<Value, String> {
    client.get(format!("{OLLAMA}{path}")).send().await.map_err(|e| e.to_string())?
        .json::<Value>().await.map_err(|e| e.to_string())
}

pub async fn post(client: &reqwest::Client, path: &str, body: Value) -> Result<Value, String> {
    client.post(format!("{OLLAMA}{path}")).json(&body).send().await.map_err(|e| e.to_string())?
        .json::<Value>().await.map_err(|e| e.to_string())
}

fn ns_to_ms(v: &Value, k: &str) -> f64 {
    v.get(k).and_then(Value::as_f64).unwrap_or(0.0) / 1e6
}

/// Streams /api/chat (NDJSON). Calls `on_token` per chunk; returns final stats.
/// Cancellation: the token is checked between chunks; dropping the response closes the HTTP
/// connection, which makes Ollama stop generating.
pub async fn chat_stream(
    client: &reqwest::Client,
    model: &str,
    messages: Vec<ChatMessage>,
    options: Value,
    cancel: CancellationToken,
    mut on_token: impl FnMut(&str),
) -> Result<Stats, String> {
    let t0 = Instant::now();
    let resp = client
        .post(format!("{OLLAMA}/api/chat"))
        .json(&json!({ "model": model, "messages": messages, "options": options, "stream": true }))
        .send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Ollama HTTP {}", resp.status()));
    }
    let mut stream = resp.bytes_stream();
    let mut buf: Vec<u8> = Vec::new();
    let mut ttft: Option<f64> = None;
    let mut last = Value::Null;
    loop {
        let chunk = tokio::select! {
            _ = cancel.cancelled() => return Err("cancelled".into()),
            c = stream.next() => c,
        };
        let Some(chunk) = chunk else { break };
        buf.extend_from_slice(&chunk.map_err(|e| e.to_string())?);
        while let Some(pos) = buf.iter().position(|b| *b == b'\n') {
            let line: Vec<u8> = buf.drain(..=pos).collect();
            if line.iter().all(|b| b.is_ascii_whitespace()) { continue; }
            let v: Value = serde_json::from_slice(&line).map_err(|e| e.to_string())?;
            if let Some(err) = v.get("error").and_then(Value::as_str) { return Err(err.to_string()); }
            if let Some(piece) = v.pointer("/message/content").and_then(Value::as_str) {
                if !piece.is_empty() {
                    if ttft.is_none() { ttft = Some(t0.elapsed().as_secs_f64() * 1000.0); }
                    on_token(piece);
                }
            }
            if v.get("done").and_then(Value::as_bool) == Some(true) { last = v; }
        }
    }
    let eval_ms = ns_to_ms(&last, "eval_duration");
    let pe_ms = ns_to_ms(&last, "prompt_eval_duration");
    let out = last.get("eval_count").and_then(Value::as_u64).unwrap_or(0);
    let pin = last.get("prompt_eval_count").and_then(Value::as_u64).unwrap_or(0);
    Ok(Stats {
        model: model.to_string(),
        ttft_ms: ttft,
        wall_ms: t0.elapsed().as_secs_f64() * 1000.0,
        load_ms: ns_to_ms(&last, "load_duration"),
        prompt_tokens: pin,
        prompt_eval_ms: pe_ms,
        output_tokens: out,
        eval_ms,
        total_ms: ns_to_ms(&last, "total_duration"),
        tokens_per_sec: if eval_ms > 0.0 { out as f64 / (eval_ms / 1000.0) } else { 0.0 },
        prompt_tokens_per_sec: if pe_ms > 0.0 { pin as f64 / (pe_ms / 1000.0) } else { 0.0 },
    })
}
