# LocalAI Studio — Complete Learning & Architecture Guide

*Built 2026-11-29 in a ~60-minute AI-assisted sprint. Everything marked ✔ was run on this machine; ✘ = written but not executed.*

## 1. Project overview and problem statement
**What:** an app that runs LLM chat, a guarded coding agent and performance measurement completely on your own laptop through Ollama.
**Problem:** cloud AI sends your prompts and code to third parties, costs money per token, and fails offline. Local inference fixes privacy, cost and availability, at the price of speed and model quality on consumer hardware. This project makes that trade-off *visible* (metrics) and *safe* (permissioned agent).

## 2. Local AI fundamentals (taught through what we measured)
| Concept | Beginner explanation | Deeper explanation | Our evidence |
|---|---|---|---|
| **Parameters** | The model's learned "knobs" | Weights of the transformer's matrices; more params ≈ more capability, more memory | llama3.2 = 3,212,749,888 params (`/api/show`) |
| **Tokens** | Word pieces the model reads and writes | BPE tokenizer maps text to integer IDs; cost and speed are counted per token (~¾ word in English) | our question = 37 prompt tokens |
| **Quantization** | Storing numbers with fewer bits | Q4_K_M ≈ 4.5 bits/weight in blocks with scales; 3.2B × ~4.5 bits ≈ 2 GB vs 6.4 GB in FP16; small quality loss | 2.02 GB on disk |
| **Dense vs MoE** | Every brain cell works vs. only some experts work | Dense: all weights are used per token. Mixture-of-Experts: a router picks k experts per token, so total params ≫ active params (fast per token, but you still need RAM for all experts) | llama3.2 is dense |
| **Context window** | How much text the model can "see" at once | Max positions (131,072 for llama3.2); KV cache memory grows linearly with `num_ctx`, so the app defaults to 4096 | `/api/show` context_length |
| **CPU vs GPU** | GPU = many small workers in parallel | Decode is memory-bandwidth bound; GPUs have 5–20× the bandwidth of laptop RAM. Ollama offloads layers to VRAM if possible | `size_vram = 0` → CPU only on Iris Xe |
| **TTFT** | Wait until the first word appears | load + prompt prefill + first decode step | cold 8.76 s, warm 0.22 s |
| **Tokens/sec** | Typing speed of the model | decode throughput = eval_count / eval_duration | ~6.5 tok/s |
| **Speculative decoding** | A small fast model guesses, the big model checks | Draft model proposes k tokens; the target verifies them in one parallel pass; accepted tokens are "free"; output distribution unchanged | not implemented (needs two compatible models) |
| **Local vs cloud** | Your laptop vs someone else's data center | Local: private, free per token, offline, slower, smaller models. Cloud: frontier quality, fast, pay per token, data leaves device | measured: 6.5 tok/s local vs typically 50–150 tok/s cloud |

## 3. Technology stack from beginner level
- **Ollama** — a local model server (built on llama.cpp). It downloads and stores GGUF models and serves a REST API on port 11434. Key endpoints: `/api/tags` (list), `/api/show` (metadata), `/api/chat` (chat, streaming NDJSON), `/api/generate` (also used with `keep_alive:0` to unload), `/api/ps` (loaded models).
- **React + TypeScript** — UI as functions of state. `useState` holds messages; every streamed token calls `setMessages` and React re-renders. TypeScript types (`ChatEvent`, `Stats`) make the UI↔backend contract explicit.
- **Vite** — dev server with hot reload; its proxy forwards `/bridge/*` to the Node backend.
- **Tauri (v2)** — a desktop shell. The UI runs in the OS WebView (WebView2 on Windows) and the backend is Rust. The frontend calls `invoke("command", args)`; Rust functions marked `#[tauri::command]` receive them. Streaming uses `Channel<T>`.
- **Rust** — a systems language with memory safety without GC. We use `reqwest` (HTTP), `tokio` (async), `serde` (JSON), `rusqlite` (SQLite) and `tokio-util` `CancellationToken`.
- **SQLite** — a database in a single file. Two tables: `conversations`, `messages` (FK with `ON DELETE CASCADE`).
- **MCP (Model Context Protocol)** — a standard JSON-RPC protocol so any AI client can discover and call tools exposed by any server (`initialize`, `tools/list`, `tools/call`).
- **Git** — two commits in this sprint, one per verified milestone.

## 4. System architecture
```
React UI ── backend.ts ──┬─ (Tauri) invoke + Channel ──► Rust commands ─┐
                         └─ (Browser) fetch NDJSON ──► Node dev bridge ─┤
                                                                         ├─► Ollama :11434 ─► llama.cpp ─► llama3.2 (CPU)
                                     SQLite (localai.db) ◄──────────────┘
```
**Why two backends?** Rust and MSVC were missing and C: was nearly full, so the Rust backend could not be built. Rather than block, we wrote a Node bridge with the *same command surface* and put both behind one TypeScript interface. The UI code is identical in both modes, which is an *adapter pattern*.

## 5. Request lifecycle (✔ verified via the browser preview)
User types → `App.send()` → `backend.chat()` → `POST /bridge/chat` → Vite proxy → `server.mjs handleChat` → SQLite insert user msg → `ollama.chatStream` → `POST /api/chat stream:true` → Ollama loads model / prefill / decode → NDJSON chunks → `{"type":"token"}` lines → UI appends text → final `done` chunk → stats computed → assistant msg saved → `{"type":"done",stats}` → stats line rendered.

## 6. Component deep dives (10-point format)

### 6.1 Ollama client (`dev-bridge/ollama.mjs`, `src-tauri/src/ollama.rs`)
1. **What:** talks to Ollama: health, list, load/unload, streaming chat with stats.
2. **Why:** a single place for the API contract and timing maths.
3. **How:** `fetch` → `res.body.getReader()` → decode bytes → split on `\n` → `JSON.parse` each line. TTFT = time from request to first non-empty content. tok/s = `eval_count / (eval_duration/1e9)`.
4. **Files:** `chatStream`, `toStats`, `health`, `listModels`, `unloadModel`, `loadModel`; Rust `chat_stream` (`tokio::select!` with the cancellation token).
5. **Data flow:** messages + options in → token callbacks + Stats out.
6. **Alternatives:** OpenAI-compatible `/v1/chat/completions` (SSE), the `ollama-js` SDK, llama.cpp server, LM Studio.
7. **Failures:** Ollama down → `health.ok=false`, red badge; unknown model → HTTP 404 → error event (test 4); a chunk split mid-line → handled by the buffer; abort → rejection with AbortError (test 5).
8. **Demo:** `pnpm fundamentals`.
9. **Interview Q:** "Why is TTFT on the first message so much bigger?" → model load from disk + prefill.
10. **Exercise:** add `repeat_penalty` to Settings and pass it through `options`.

### 6.2 Dev bridge server (`dev-bridge/server.mjs`)
1. A localhost HTTP API mirroring the Tauri commands. 2. Lets the UI work without Rust. 3. A route table maps `"METHOD /path"` to async functions; `/chat` and `/agent/run` stream NDJSON; `activeChats` maps requestId → AbortController; `res.on("close")` aborts if the client disconnects. 4. `handleChat`, `handleAgent`, `routes`. 5. UI ↔ bridge ↔ Ollama/SQLite. 6. Express/Fastify, SSE, WebSockets. 7. Bad JSON → 500 with an error message; client disconnect → abort upstream. 8. `node dev-bridge/server.mjs`, then `curl 127.0.0.1:1421/health`. 9. "Why bind to 127.0.0.1?" → not reachable from the LAN. 10. Add `GET /stats/summary` returning the average tok/s from SQLite.

### 6.3 SQLite persistence (`db.mjs`, `db.rs`)
1. Stores conversations and messages with per-message stats JSON. 2. Chats survive restarts. 3. WAL mode; FK cascade; index on `(conversation_id,id)`; prepared statements (no SQL injection). 4. `openDb`, `addMessage`, `getMessages`… 5. Message is written before (user) and after (assistant) generation; partial output is saved on cancel. 6. JSON files, IndexedDB, Postgres. 7. Locked DB → error is surfaced; corrupt stats JSON → parsed as null in Rust. 8. Restart the bridge; chats are still listed. 9. "Why store stats per message?" → historical performance analysis. 10. Add a "rename conversation" button (backend route already exists).

### 6.4 React UI (`src/App.tsx`, `components/*`)
1. Chat, sidebar, model selector, status, tabs, settings, metrics, agent. 2. The demo surface. 3. State: `messages`, `busy`, `cancelRef`; streaming updates replace the last message immutably; settings live in localStorage; the theme uses a `data-theme` attribute + CSS variables. 4. `send`, `openConv`, `newChat`, `MetricsPanel`, `AgentPanel`, `SettingsPanel`. 5. Events → state → render. 6. Vue/Svelte, Zustand/Redux, Tailwind. 7. Ollama offline → disabled Send + hint; error events → red banner. 8. Toggle theme and resize to phone width. 9. "Why not re-render the whole list per token?" → React diffs; for very long chats you would virtualize. 10. Render markdown safely (react-markdown without raw HTML).

### 6.5 Coding agent (`dev-bridge/agent.mjs`, `AgentPanel.tsx`)
1. An LLM that uses tools in a loop to complete a coding task. 2. Turns chat into action, safely. 3. Tool schemas are sent to the model → `tool_calls` → `executeTool` → result appended as a `tool` message → repeat (max 8). Gated tools suspend on a Promise until the UI approves. 4. `runAgent`, `executeTool`, `safeResolve`, `checkCommand`, `lineDiff`, `parseTextToolCall`. 5. Task → model ↔ tools ↔ filesystem; events → UI timeline. 6. **Pi** coding harness, Aider, OpenHands, Claude Code, LangGraph. 7. Model hallucinates tools → "Unknown tool" result; path escape → PolicyError; user rejects → the model is told so; infinite loop → step limit; hang → cancel / timeout. 8. Ask it to create `hello.py`, then show the diff and Reject. 9. "How do you stop prompt injection from a README?" → approvals + confinement + no network; mitigation, not a guarantee. 10. Add a `search_files` read-only tool with a regex and a result cap.
**Observed honestly:** llama3.2 3B called `list_dir`, then skipped `read_file` and hallucinated a summary; it later produced truncated content `print(` and invented `create_dir`/`mkdir`. Small models are weak at tool use, which is exactly why the gates matter.

### 6.6 Pi coding harness
Pi (`@mariozechner/pi-coding-agent`) is a minimal terminal coding agent that can target OpenAI-compatible endpoints such as Ollama's `/v1`. **It was not installed or integrated in this sprint.** The custom loop above is *not* Pi. Integration plan: install it, point it at `http://127.0.0.1:11434/v1` with a tool-capable model, and spawn it from the backend with the workspace as cwd behind the same approval UI.

### 6.7 MCP (`mcp/workspace-server.mjs`, `mcp/demo-client.mjs`)
1. A protocol server exposing `analyze_workspace`. 2. Shows standard tool interoperability (Claude Desktop, IDEs and others can use the same server). 3. Newline-delimited JSON-RPC over stdio: `initialize` → `notifications/initialized` → `tools/list` → `tools/call`. 4. As named. 5. Client spawns server → requests → JSON result → LLM summary. 6. The official `@modelcontextprotocol/sdk`, HTTP transport. 7. Path escape → `isError` result (✔ demonstrated); parse error → -32700. 8. `node mcp/demo-client.mjs <folder>`. 9. "MCP vs function calling?" → function calling is how a model *asks*; MCP is how tools are *packaged and discovered* across apps. 10. Add a `classify_files` tool.

### 6.8 Rust/Tauri backend (✘ not compiled)
Commands: `ollama_health, list_models, running_models, load_model, unload_model, list_conversations, create_conversation, rename_conversation, delete_conversation, get_messages, cancel_chat, chat_stream`. State is `AppState { reqwest::Client, Mutex<Connection>, Mutex<HashMap<id, CancellationToken>> }`. The DB file goes in `app_data_dir()`. The capability file only grants `core:default` (no fs/shell plugin for the webview).
**Rust fundamentals used:** ownership (`String` moved into a Channel event), `Result<T,String>` error propagation with `?`, `async fn` + `.await`, `Mutex` for shared state, `serde` derive with `#[serde(tag="type")]` to produce `{"type":"token",...}` exactly like the bridge.

## 7. Security summary
See SECURITY.md. Layers: localhost-only → workspace confinement (realpath) → read-only automatic / write+exec approval → deny-list + timeouts + output caps → step/time limits → untrusted-data framing → minimal Tauri capabilities.

## 8. Performance benchmarking
See BENCHMARKS.md. Cold: load 6.58 s, TTFT 8.76 s. Warm: TTFT 0.22 s. Decode ~6.5–7.3 tok/s CPU-only. Rule of thumb: decode tok/s ≈ memory bandwidth / bytes per token (≈ model size).

## 9. Important files
| File | Role |
|---|---|
| `src/lib/backend.ts` | Transport adapter (Tauri vs bridge), shared types |
| `src/App.tsx` | Chat, sidebar, model selection, streaming state |
| `src/components/AgentPanel.tsx` | Agent timeline, approvals, diff |
| `dev-bridge/ollama.mjs` | NDJSON streaming + stats |
| `dev-bridge/agent.mjs` | Tool loop + security policy |
| `dev-bridge/db.mjs` | SQLite |
| `src-tauri/src/lib.rs` | Rust commands (unverified) |
| `tests/smoke.test.mjs` | 13 tests |
| `scripts/benchmark.mjs`, `scripts/ollama-fundamentals.mjs` | Measurements |
| `mcp/*` | MCP server + client |

## 10. Mistakes and debugging during the sprint
1. **C: had 3.3 GB free** → the project was moved to D:, a pnpm store was set on D:, and the Rust install was deferred.
2. **pnpm `ERR_PNPM_IGNORED_BUILDS` (esbuild)** → packages were installed anyway; esbuild's postinstall is only a check, and Vite ran fine. (Fix later: `pnpm approve-builds`.)
3. **`curl 127.0.0.1:1420` failed** → Vite listened on `localhost` (IPv6 `::1`); we used `localhost`.
4. **`node --test tests/` → "Cannot find module"** in Node 24 → pass the file path explicitly.
5. **Agent unreliability** with llama3.2 → added a text-JSON tool-call parser, unknown-tool handling and approvals.

## 11. Revision cheat sheet
- Ollama port 11434; chat = `/api/chat`; unload = `keep_alive: 0`; loaded = `/api/ps`.
- Stats: `load_duration`, `prompt_eval_count/duration`, `eval_count/duration`, `total_duration` (all in ns).
- TTFT ≈ load + prefill. Decode is bandwidth-bound. Q4_K_M ≈ 4.5 bits/weight.
- Tauri: `invoke` = request/response; `Channel` = stream; capabilities = permission allow-list.
- Agent safety = confinement + approval + limits + untrusted framing.
- MCP = JSON-RPC: initialize → tools/list → tools/call.
