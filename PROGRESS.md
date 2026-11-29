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
- `src-tauri/` Rust backend (Ollama streaming over Channel, cancellation tokens, rusqlite, 12 commands). **Never compiled.** Expect small compile fixes.
- Tauri transport branch in `src/lib/backend.ts`
- Windows packaging config (`bundle.targets: nsis, msi`)

## Partially implemented
- The coding agent works only through the dev bridge (not ported to Rust).
- Agent quality: llama3.2 3B is **unreliable** at tool calling. It skipped `read_file` and invented a summary, produced truncated file content (`print(`), and invented tools (`create_dir`, `mkdir`). The safety layer handled all of these; the task itself did not succeed.
- MCP: a hand-written server plus demo client; not wired into the UI yet.

## Deferred
- **Pi coding harness integration**: not installed, not attempted. The current agent is a custom loop, **not** Pi.
- Rust toolchain + MSVC install (needs approval and ~5â€“7 GB, mostly on C:, which is too full)
- Windows installer build, cross-model comparison (only one chat model), markdown rendering, RAG with nomic-embed-text, speculative decoding demo

## Next steps
1. Free space on C: (or install rustup with `CARGO_HOME`/`RUSTUP_HOME` on D:), install MSVC Build Tools, then `pnpm tauri dev` and fix compile errors.
2. Port `agent.mjs` to Rust (`agent.rs`) with the same tests.
3. Try a stronger tool-calling model (for example qwen2.5-coder 7B) after asking about disk and RAM.
4. Install Pi and run it against Ollama's OpenAI-compatible endpoint (`/v1`).

