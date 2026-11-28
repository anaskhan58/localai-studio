# Architecture

```
┌──────────────────────── React + TypeScript UI (src/) ────────────────────────┐
│ App.tsx (chat, sidebar, model selector, status)  AgentPanel  MetricsPanel    │
│                         src/lib/backend.ts  (single API surface)             │
└───────────────┬──────────────────────────────────────────┬───────────────────┘
   isTauri? yes │ invoke() + Channel<ChatEvent> (IPC)      │ no: fetch + NDJSON via Vite proxy /bridge
                ▼                                          ▼
┌──── Rust backend (src-tauri/) ────┐        ┌──── Node dev bridge (dev-bridge/) ────┐
│ lib.rs   #[tauri::command]s       │        │ server.mjs  HTTP routes, 127.0.0.1    │
│ ollama.rs reqwest NDJSON stream   │ mirror │ ollama.mjs  fetch NDJSON stream        │
│ db.rs    rusqlite                 │◄──────►│ db.mjs      node:sqlite                │
│ (agent: not ported yet)           │        │ agent.mjs   guarded tool loop          │
└───────────────┬───────────────────┘        └───────────────┬────────────────────────┘
                └──────────── HTTP 127.0.0.1:11434 ──────────┘
                                   ▼
                     Ollama (llama.cpp engine) → llama3.2 3.2B Q4_K_M on CPU
```

## Chat request lifecycle (verified in the browser preview)
1. The user presses Enter. `App.send()` creates a conversation if needed (`POST /conversations`) and appends an empty assistant bubble.
2. `backend.chat()` POSTs `/bridge/chat`. Vite proxies it to `127.0.0.1:1421/chat` (in Tauri: `invoke("chat_stream", {req, onEvent: Channel})`).
3. The backend stores the user message in SQLite, loads the history, and prepends the system prompt.
4. The backend calls `POST /api/chat {stream:true, options}` on Ollama. Ollama loads the model if needed (`load_duration`), evaluates the prompt (prefill), then decodes tokens.
5. Each NDJSON line `{message:{content}}` becomes `{"type":"token"}` → the UI appends the text to the bubble (React state).
6. The final line `done:true` carries timings. The backend computes TTFT (wall clock), tok/s and so on, saves the assistant message with its stats, and emits `{"type":"done",stats}`.
7. **Cancel:** the UI calls `/chat/cancel` and aborts its fetch → the backend's AbortController aborts the Ollama request → the partial text is saved with `[generation cancelled]`. In Rust, a `CancellationToken` is checked in `tokio::select!` between chunks.

## Agent loop
`runAgent()` sends `messages` plus a JSON-schema `tools` list to `/api/chat` (non-streaming) and reads `message.tool_calls`. Llama 3.2 sometimes prints the call as JSON text instead; `parseTextToolCall()` handles that. One tool runs per step through `executeTool()`, and the result goes back as a `role:"tool"` message wrapped in `<tool_output>` tags. The loop ends when the model answers without calling a tool, after 8 steps, after 5 minutes, or on cancel. Gated tools emit `approval_required` and wait on a Promise that `/agent/approve` resolves.

## Key decisions
| Decision | Why | Alternative |
|---|---|---|
| Tauri over Electron | ~10× smaller binary, Rust backend, uses the OS WebView2 | Electron (bundles Chromium + Node) |
| Ollama over llama.cpp directly | model management, REST API, quantized GGUF out of the box | llama.cpp server, LM Studio, vLLM (GPU servers) |
| Backend owns Ollama/DB/fs access | keeps the webview sandboxed; one place for policy | calling Ollama from the browser (CORS, no policy point) |
| NDJSON streaming end to end | matches Ollama's native format, trivial to parse | SSE, WebSockets |
| `node:sqlite` in the bridge | no native npm build (no MSVC on this machine) | better-sqlite3 |
| Dual transport behind `backend.ts` | lets the UI run without the Rust toolchain | blocking on toolchain install |
| Custom agent loop instead of Pi | Pi not installed; a small loop is fully auditable | Pi coding harness, Aider, OpenHands |
