// Thin Ollama REST client. Mirrors src-tauri/src/ollama.rs.
export const OLLAMA = process.env.OLLAMA_HOST || "http://127.0.0.1:11434";

async function json(path, body, signal) {
  const r = await fetch(OLLAMA + path, {
    method: body ? "POST" : "GET",
    body: body ? JSON.stringify(body) : undefined,
    signal,
  });
  if (!r.ok) throw new Error(`Ollama ${path} -> HTTP ${r.status}: ${await r.text()}`);
  return r.json();
}

export async function health() {
  try {
    const v = await json("/api/version", null, AbortSignal.timeout(2000));
    return { ok: true, version: v.version };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
}

export const listModels = async () => (await json("/api/tags")).models;
export const runningModels = async () => (await json("/api/ps")).models;
// keep_alive: 0 unloads immediately; a long keep_alive with no prompt preloads the model.
export const unloadModel = (model) => json("/api/generate", { model, keep_alive: 0 });
export const loadModel = (model) => json("/api/generate", { model, keep_alive: "10m" });

/**
 * Stream a chat completion. Calls onToken(text) per chunk and resolves with stats.
 * Ollama streams newline-delimited JSON (NDJSON); the final object has done=true + timings.
 */
export async function chatStream({ model, messages, options, signal, onToken }) {
  const t0 = performance.now();
  const r = await fetch(OLLAMA + "/api/chat", {
    method: "POST",
    body: JSON.stringify({ model, messages, options, stream: true }),
    signal,
  });
  if (!r.ok) throw new Error(`Ollama /api/chat -> HTTP ${r.status}: ${await r.text()}`);
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = "", ttftMs = null, final = null;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      const c = JSON.parse(line);
      if (c.error) throw new Error(c.error);
      const piece = c.message?.content || "";
      if (piece) {
        if (ttftMs === null) ttftMs = performance.now() - t0;
        onToken(piece);
      }
      if (c.done) final = c;
    }
  }
  return toStats(final, ttftMs, performance.now() - t0);
}

export function toStats(f, ttftMs, wallMs) {
  if (!f) return { ttft_ms: ttftMs, wall_ms: wallMs };
  const ms = (ns) => (ns ? ns / 1e6 : 0);
  return {
    ttft_ms: ttftMs,
    wall_ms: wallMs,
    load_ms: ms(f.load_duration),
    prompt_tokens: f.prompt_eval_count ?? 0,
    prompt_eval_ms: ms(f.prompt_eval_duration),
    output_tokens: f.eval_count ?? 0,
    eval_ms: ms(f.eval_duration),
    total_ms: ms(f.total_duration),
    tokens_per_sec: f.eval_duration ? f.eval_count / (f.eval_duration / 1e9) : 0,
    prompt_tokens_per_sec: f.prompt_eval_duration ? f.prompt_eval_count / (f.prompt_eval_duration / 1e9) : 0,
  };
}
