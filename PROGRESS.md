# Progress (sprint of 2026-11-29, ~60 min)

## Implemented and verified (real execution)
- Environment audit (i5-1135G7, 15.7 GB RAM, Iris Xe, **C: 3.3 GB free**, Ollama 0.9.0, llama3.2 + nomic-embed-text, Node 24, pnpm 12, Git, WebView2 158; **no Rust, no MSVC**, no Pi)
- Ollama fundamentals script: discovery, metadata, streaming, timing stats
- React/TS UI in the browser preview: chat, streaming, stop, model selector, status, sidebar, new/delete chat, theme, settings, metrics, agent tab
- Node dev bridge: all routes; SQLite persistence (conversation saved and listed in the sidebar)
- Coding agent: tool loop ran live with llama3.2 (`list_dir` call, approval card with diff, reject, unknown-tool handling, cancel)
- 13/13 smoke tests pass (`tests/last-run.tap`)
- Benchmark (cold/warm) and MCP server + client demo (`mcp/demo-output.txt`)

## Implemented but unverified
- `src-tauri/` Rust backend (Ollama streaming over Channel, cancellation tokens, rusqlite, 12 commands). **Compiles with 0 errors** (Rust 1.100.1, MSVC 14.44; first build 5m45s), and `pnpm tauri dev` opens the native "LocalAI Studio" window. **Desktop chat verified** (2026-11-29): streamed reply delivered over the Tauri Channel (7/7 tokens, no send errors), saved to `%APPDATA%\dev.localai.studio\localai.db`, TTFT 1.74 s with model warm-up, 9.5 tok/s.
- Bug fixed on the way: `@tauri-apps/api` 2.12 vs `tauri` crate 2.13 mismatch (aligned to 2.13), and the first reply had a silent ~25 s cold-load wait (now: model warm-up on start + loading hint).
- Tauri transport branch in `src/lib/backend.ts` (verified by the desktop chat above)
- **Windows installers built** with `pnpm tauri build` (release build 5m22s): `src-tauri/target/release/bundle/nsis/LocalAI Studio_0.1.0_x64-setup.exe` (3.54 MiB) and `bundle/msi/LocalAI Studio_0.1.0_x64_en-US.msi` (4.96 MiB). The release `.exe` was launched and verified to load the UI and call Rust over IPC under the production CSP (it preloaded the model). Running the installers themselves has not been tested.

## Partially implemented
- The coding agent works only through the dev bridge (not ported to Rust).
- Agent quality: llama3.2 3B is **unreliable** at tool calling. It skipped `read_file` and invented a summary, produced truncated file content (`print(`), and invented tools (`create_dir`, `mkdir`). The safety layer handled all of these; the task itself did not succeed.
- MCP: a hand-written server plus demo client; not wired into the UI yet.

## Deferred
- **Pi coding harness integration**: not installed, not attempted. The current agent is a custom loop, **not** Pi.
- Cross-model comparison (only one chat model), markdown rendering, RAG with nomic-embed-text, speculative decoding demo

## Next steps
2. Port `agent.mjs` to Rust (`agent.rs`) with the same tests.
3. Try a stronger tool-calling model (for example qwen2.5-coder 7B) after asking about disk and RAM.
4. Install Pi and run it against Ollama's OpenAI-compatible endpoint (`/v1`).
