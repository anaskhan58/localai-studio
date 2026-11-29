# LocalAI Studio

A privacy-first app for chatting with local LLMs, running a guarded coding agent and measuring inference performance. It needs no paid APIs and no cloud. All inference runs through **Ollama** on `127.0.0.1`.

> **Current status (honest):** the React UI and the Node **dev bridge** backend are implemented and verified in a **browser preview**. The **Rust/Tauri** backend (`src-tauri/`) has been written to mirror the bridge but has **not been compiled yet**, because this machine has no Rust toolchain or MSVC Build Tools and C: has under 5 GB free. See [PROGRESS.md](PROGRESS.md).

## Features (verified in browser preview)
- ChatGPT-style chat with **real-time token streaming**, a Stop (cancel) button, and per-message stats (tokens, tok/s, TTFT, load time)
- Automatic **model discovery** (`/api/tags`), a model selector (embedding models hidden), and an Ollama status indicator (polled every 10 s)
- Conversation sidebar, new chat and delete, **SQLite persistence** (`data/localai.db`)
- Settings: theme (light/dark), temperature, top-p, `num_ctx`, `num_predict`, system prompt
- Performance tab: last-run metrics, resident models and memory (`/api/ps`), explicit **load/unload**
- Coding agent tab: workspace selection, `list_dir`/`read_file` (automatic), `write_file` with **diff preview + approval**, `run_command` with **approval + deny-list + timeout**, step limit, cancel, and a tool-call timeline
- Minimal **MCP server** (stdio JSON-RPC) with one read-only `analyze_workspace` tool, plus a demo client
- Responsive layout (the sidebar collapses under 760 px)

## Run it (browser preview)
Prerequisites: Node 22.5+ (built-in `node:sqlite`), pnpm, and Ollama with `llama3.2` pulled.
```powershell
cd D:\localai-studio
pnpm install
node dev-bridge/server.mjs        # terminal 1 – backend on 127.0.0.1:1421
pnpm dev                          # terminal 2 – UI on http://localhost:1420
```
Other commands:
```powershell
pnpm test                          # 13 smoke tests (needs Ollama running)
pnpm bench                         # cold/warm benchmark -> markdown table
pnpm fundamentals                  # Ollama API walkthrough (discovery, metadata, streaming, stats)
node mcp/demo-client.mjs D:\localai-studio\sandbox-workspace   # MCP demo
```

## Run it as a desktop app (verified)
Requires Rust (`rustup`), the MSVC C++ Build Tools and WebView2. In this mode the UI detects Tauri and calls the Rust commands through IPC instead of the bridge; no Node backend is needed.
```powershell
pnpm tauri dev      # development window with hot reload
pnpm tauri build    # release .exe + installers
```
Installers are written to `src-tauri/target/release/bundle/`: `nsis/LocalAI Studio_0.1.0_x64-setup.exe` and `msi/LocalAI Studio_0.1.0_x64_en-US.msi`. Ollama must be installed and running on the target machine.

## Demo script (3 minutes)
1. Show the green `● Ollama 0.9.0` badge and the model dropdown (llama3.2 · 3.2B · Q4_K_M).
2. Ask a question, watch tokens stream, and point at the stats line under the reply.
3. Ask for something long, press **Stop**, and show `[generation cancelled]` saved in history.
4. Open the Performance tab: unload, then load and show the load time; CPU-only (VRAM 0).
5. Open the Coding agent tab and ask it to create a file. The diff preview appears, then **Reject** or **Approve**.
6. Run `pnpm test` to show the security tests (path escape, blocked commands, rejected writes).
