# LocalAI Studio — Complete Interview Preparation & Project Mastery

> **Honesty rule:** I designed and directed this project and built it with AI-assisted development (Claude Code). I can explain and modify every component. The Rust/Tauri backend is written but not yet compiled. The verified app runs as a browser preview with a Node backend. The agent is a custom tool loop, not Pi.

## 1. 30-second introduction
"LocalAI Studio is a privacy-first app for running LLMs entirely on a laptop. It streams chat from local models through Ollama, saves conversations in SQLite, measures real inference metrics like time-to-first-token and tokens per second, and includes a coding agent that can read files freely but must ask the user before any file write or shell command. I built it AI-assisted in a one-hour sprint and verified it with 13 automated tests against a real 3B model."

## 2. Two-minute pitch
Problem: cloud AI leaks data and costs per token. Solution: a desktop-style app over Ollama. Architecture: a React/TypeScript UI behind a single `backend.ts` adapter that talks to either Rust/Tauri IPC or a Node dev bridge with the same commands. Streaming is NDJSON end to end, with cancellation propagated to Ollama. SQLite stores chats with per-message stats. The agent uses Ollama tool calling with workspace confinement, a diff preview and approvals. Results: CPU-only i5 laptop, llama3.2 3B Q4_K_M at ~6.5 tok/s, cold TTFT 8.8 s vs warm 0.22 s. Limitation I found: the 3B model is unreliable at tool use, which validated the human-in-the-loop design.

## 3. Five-minute architecture walk-through
1. Draw the diagram (UI → adapter → {Rust | Node} → Ollama → llama.cpp → model; SQLite at the side).
2. Walk the chat lifecycle (ARCHITECTURE.md §lifecycle), then cancel.
3. Explain the metrics: where TTFT comes from, why prefill ≫ decode.
4. Agent loop and the four security layers.
5. Trade-offs: Tauri vs Electron, NDJSON vs SSE, dual backend, custom loop vs Pi.
6. Status: what is verified vs not.

## 4. Thirty-minute technical interview script
| Min | Topic | Show |
|---|---|---|
| 0–3 | Intro + demo of streaming chat | UI |
| 3–8 | Architecture diagram + adapter pattern | `backend.ts` |
| 8–13 | Streaming internals + cancel | `ollama.mjs chatStream`, `server.mjs handleChat` |
| 13–18 | Metrics + local inference theory | Performance tab, BENCHMARKS.md |
| 18–24 | Agent loop + security | `agent.mjs`, approval demo, `pnpm test` |
| 24–27 | Rust/Tauri design | `lib.rs chat_stream`, Channel, CancellationToken |
| 27–30 | Limitations + roadmap | PROGRESS.md |

## 5. Fifty technical questions with answers
(B = beginner answer, P = professional answer)

**Local inference**

1. *What is Ollama?* B: an app that runs AI models locally. P: a Go server wrapping llama.cpp that manages GGUF models and exposes a REST API on :11434 with streaming NDJSON.
2. *What does Q4_K_M mean?* P: 4-bit k-quant, medium variant; weights are quantized in blocks with per-block scales (~4.5 bits/weight); 3.2B params → ~2 GB.
3. *Why is decode slower than prefill?* P: prefill batches all prompt tokens (compute-bound GEMM); decode generates one token per pass and must stream all weights from memory (bandwidth-bound). Measured: 298 vs 6.5 tok/s.
4. *What is TTFT made of?* P: queue + model load (if cold) + prefill + first decode step. Cold 8.76 s vs warm 0.22 s.
5. *What is keep_alive?* P: how long Ollama keeps a model resident after a request (default 5 min); `0` unloads it. Used for our unload button.
6. *Dense vs MoE?* P: MoE activates top-k experts per token, so compute per token is low but all experts must sit in memory.
7. *Context window cost?* P: KV cache grows with context length × layers × hidden size; that's why `num_ctx` defaults to 4096.
8. *Speculative decoding?* P: a draft model proposes k tokens and the target verifies them in one pass; this gives speed-up without changing the output distribution. Not implemented.
9. *Why CPU-only here?* P: Iris Xe iGPU isn't used by Ollama's default backends; `/api/ps` showed `size_vram=0`.
10. *How would you speed it up?* P: GPU offload, a smaller or more aggressive quant, shorter prompts / KV reuse, keep the model warm, speculative decoding, batching for multi-user.
11. *Temperature vs top-p?* P: temperature rescales logits (sharper/flatter); top-p samples from the smallest token set whose cumulative probability ≥ p.
12. *What's a token?* P: a subword ID from a BPE vocabulary; all costs and limits are counted in tokens.

**Streaming and backend**

13. *How does streaming work?* P: Ollama writes one JSON object per line; I read the body stream, buffer bytes, split on newline, parse, forward each token as an NDJSON event to the UI.
14. *Why buffer?* P: TCP chunks don't align with lines; a JSON object can be split across reads.
15. *How does cancel work?* P: the UI aborts its fetch and calls `/chat/cancel`; the server's AbortController aborts the upstream fetch; closing the socket makes Ollama stop. The partial reply is saved. In Rust: `CancellationToken` + `tokio::select!`.
16. *NDJSON vs SSE vs WebSocket?* P: NDJSON matches Ollama and works with fetch streams; SSE adds event framing and reconnects but only GET by default with EventSource; WebSocket is bidirectional but heavier. Request/response streaming didn't need bidirectional.
17. *Why does the backend call Ollama instead of the browser?* P: one policy point, no CORS issues, DB access, and in Tauri the webview stays sandboxed.
18. *Why bind to 127.0.0.1?* P: not reachable from the network; there is no auth on the bridge.
19. *How are errors surfaced?* P: typed events (`error`, `cancelled`); tested with an unknown model.
20. *How do you compute tok/s?* P: `eval_count / eval_duration` from Ollama's own timers, not wall clock, so network/UI overhead is excluded. TTFT is wall clock on the server.

**Tauri / Rust**

21. *Tauri vs Electron?* P: Tauri uses the OS WebView and a Rust backend → small binaries and lower RAM; Electron ships Chromium + Node and is more consistent across OSes.
22. *How does the frontend call Rust?* P: `invoke("cmd", args)` → IPC → `#[tauri::command]` function; args are deserialized with serde; it returns `Result<T,String>`.
23. *How do you stream from Rust?* P: Tauri v2 `Channel<ChatEvent>` passed as a command argument; `on_event.send(...)` per token.
24. *What are capabilities?* P: a per-window allow-list of permissions; ours grants only `core:default`.
25. *Why Mutex around the connection?* P: rusqlite `Connection` isn't `Sync`; commands run concurrently.
26. *Is the Rust code verified?* P: **No.** It is written but not compiled, because the toolchain is missing. I'd expect minor compile fixes. The behaviour it mirrors is verified in the Node bridge.
27. *Why `#[serde(tag="type")]`?* P: it produces `{"type":"token","text":...}`, which is identical to the bridge events, so the TS types serve both.

**Persistence**

28. *Schema?* P: conversations(id, title, model, timestamps), messages(id, conversation_id FK cascade, role CHECK, content, stats JSON, created_at), index on (conversation_id, id).
29. *Why SQLite?* P: embedded, zero-config, ACID, single file per user, perfect for desktop.
30. *Why `node:sqlite`?* P: built into Node 22+, no native compilation (no MSVC here).
31. *SQL injection?* P: prepared statements with bound parameters everywhere.

**Agent**

32. *How does the agent loop work?* P: messages + tool JSON schemas → model returns `tool_calls` → execute one → append as a `tool` message → repeat until a plain answer or 8 steps.
33. *How do approvals work technically?* P: `executeTool` awaits `approve()`, which emits an `approval_required` event and returns a Promise stored in a map; `/agent/approve` resolves it.
34. *How do you confine paths?* P: resolve against the root, check the prefix with a separator, then realpath the deepest existing ancestor to defeat symlinks. Tested against `..`, absolute paths and nested traversal.
35. *Is the command deny-list secure?* P: no, it's defence in depth; the real control is approval. A production system would add an OS sandbox (container/AppContainer).
36. *Prompt injection?* P: tool output is wrapped as untrusted data; but the true protections are capability limits and human approval, because models can't reliably ignore injected text.
37. *What failed with llama3.2?* P: skipped reading and hallucinated a summary, truncated file content, invented tools. All were caught by the design.
38. *Is this Pi?* P: no. Pi isn't integrated; that's the next step via Ollama's OpenAI-compatible endpoint.
39. *Why only one tool per step?* P: simpler approvals and easier reasoning for small models.
40. *Why non-streaming for the agent?* P: tool-call parsing is simpler on a complete message; latency is dominated by inference anyway.

**MCP**

41. *What is MCP?* P: an open JSON-RPC protocol for exposing tools/resources/prompts to AI clients over stdio or HTTP.
42. *Handshake?* P: `initialize` (versions + capabilities) → `notifications/initialized` → `tools/list` → `tools/call`.
43. *Why hand-write it?* P: for learning and zero dependencies; I'd use the official SDK in production.

**Testing / quality**

44. *What do your tests cover?* P: 13 tests: connectivity, discovery, streaming, error handling, cancellation, persistence, path restriction, command policy, approval semantics, diff, parser.
45. *Are they unit or integration?* P: a mix; 5 hit the real Ollama (integration), the rest are pure.
46. *What's untested?* P: the UI (no Playwright), the Rust backend, and concurrency stress.

**Design / scale**

47. *How would you support multiple users?* P: Ollama `OLLAMA_NUM_PARALLEL`, a request queue, or move to vLLM on a GPU server with continuous batching; add auth.
48. *How would you add RAG?* P: embed chunks with nomic-embed-text (`/api/embed`), store vectors (sqlite-vec), retrieve top-k, inject with citations.
49. *Biggest trade-off you made?* P: shipping a verified Node bridge instead of an unverified Rust build, keeping the same interface so the swap is mechanical.
50. *What would you do next?* P: compile Tauri, port the agent to Rust, try a stronger tool model, integrate Pi, add Playwright tests and an installer.

## 6. Perspectives
- **Recruiter:** "Built a privacy-first local AI app with streaming chat, an agent with safety approvals, and real benchmarks; React/TS, Node, Rust/Tauri, SQLite, MCP."
- **CEO:** zero inference cost, data never leaves the device, works offline; the risk is weaker models on laptops.
- **CTO:** a clear adapter boundary, a single policy point, tested security primitives, an honest status ledger; gaps are the Rust build and the OS sandbox.
- **Technical interviewer:** will probe streaming, cancellation, path safety and why numbers look the way they do. Answer with file and function names.

## 7. Aggressive follow-ups and defensible answers
- *"So it's not really a Tauri app?"* → "Correct today. The Tauri backend is written and the UI already supports it, but I haven't compiled it, because the machine lacked the Rust toolchain and disk space. The browser preview runs the same UI against a backend with an identical contract, and that is what I verified."
- *"Did you write this code?"* → "I built it AI-assisted: I set the architecture, constraints and security requirements, and reviewed, ran and debugged the results. I can walk through any function and modify it live."
- *"Your agent failed its task."* → "Yes, with a 3B model. The run showed why the approval layer exists: it caught a broken write. The next step is a stronger tool-calling model."
- *"The deny-list is bypassable."* → "Agreed. It's defence in depth; approval is the boundary, and production would add OS sandboxing."
- *"6.5 tok/s is slow."* → "It's CPU-bound on a 4-core laptop. Decode speed is bounded by memory bandwidth over model size; a GPU or a smaller quant would help, and the app measures exactly that."

## 8. Live debugging exercises
1. Stop Ollama and watch the badge turn red, then explain the polling in `App.tsx`.
2. Select a non-existent model with curl `POST /chat` and trace the error event.
3. Break the NDJSON buffering (remove the remainder handling) and see why test 3 can fail.
4. Make `safeResolve` use `startsWith(root)` without the separator and craft `D:\localai-studio\sandbox-workspace-evil` to show the bug.

## 9. Code modification exercises
1. Add a `repeat_penalty` setting.
2. Add a conversation rename UI. 3. Add a `search_files` agent tool with tests. 4. Add markdown rendering without raw HTML. 5. Add a cross-model benchmark chart in the Performance tab. 6. Persist agent runs in SQLite.

## 10. Demo script
See README "Demo script" (6 steps, ~3 min). Always demo **Stop** and **Reject**: they prove control.

## 11. Resume descriptions (verified claims only)
- **LocalAI Studio** — Privacy-first local LLM app (React/TypeScript, Node, Ollama, SQLite; Rust/Tauri backend in progress). Streaming chat with cancellation and per-message inference metrics (TTFT, tok/s, load time); a coding agent with workspace confinement, diff preview and human approval for writes and shell commands; a hand-written MCP server; 13 automated tests against a live 3B model. Benchmarked llama3.2 Q4_K_M on CPU: cold TTFT 8.8 s → warm 0.22 s, ~6.5 tok/s.
- One-liner: *Built an offline AI desktop-style studio with streaming local LLM chat, a permission-gated coding agent and real inference benchmarking.*

## 12. Questions about limitations (prepare these)
Rust uncompiled · no installer · agent not Pi · llama3.2 weak at tools · no OS sandbox · no UI tests · bridge has no auth · single model benchmarked · no markdown rendering.

## 13. Handling unfamiliar questions
1. Restate the question. 2. Say what you know for sure, tied to your code. 3. Reason out loud from first principles (memory bandwidth, IPC, trust boundaries). 4. Say what you'd check and how ("I'd look at `/api/ps`…"). 5. Never invent a feature; say "not implemented, here's how I would."

## Unfinished sections
Per-question "likely follow-up / technical defense / evidence" are given in condensed form in §5 and §7 rather than per question. A comprehension assessment has **not** been done yet; no learning milestone is marked mastered.
