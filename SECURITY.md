# Security

## Controls implemented (and tested in `tests/smoke.test.mjs`)
| Control | Where | Test |
|---|---|---|
| Backend binds only to `127.0.0.1`; Ollama reached only on localhost | `dev-bridge/server.mjs`, `ollama.mjs` | manual |
| Workspace confinement: `path.resolve` + prefix check + `realpath` of the deepest existing ancestor (stops `..`, absolute paths and symlink escapes) | `agent.mjs: safeResolve` | ✔ tests 7, 12 |
| Read-only tools run automatically; **every** write and shell command needs explicit approval in the UI | `executeTool` + `approval_required` event | ✔ tests 9–11 |
| Diff preview before a write is approved | `lineDiff` | ✔ test 10 |
| Command deny-list (recursive delete, format, network downloads, shell chaining into powershell/cmd, `..`), 300-char limit, 20 s timeout, 8 KB output cap | `checkCommand`, `exec` options | ✔ tests 8, 11 |
| Step limit (8), wall-clock limit (5 min), cancel button | `runAgent`, `/agent/cancel` | ✔ cancel verified in UI |
| Tool outputs wrapped in `<tool_output>` and the system prompt says they are untrusted data | `SYSTEM_PROMPT` | – (mitigation, not a guarantee) |
| File size cap of 64 KB for read and write | `LIMITS.maxFileBytes` | – |
| MCP server read-only, confined to an allowed root | `mcp/workspace-server.mjs` | ✔ escape attempt refused in demo |
| Tauri: the capability file grants only `core:default`; no fs/shell plugins are exposed to the webview; strict CSP | `src-tauri/capabilities`, `tauri.conf.json` | ✘ not built yet |

## Known limitations
- The deny-list is a **defence in depth** only. The real control is human approval; a deny-list can always be bypassed (for example through scripts the agent writes and you then approve to run).
- Commands run as **your user** with no OS sandbox (no container, no job object, no AppContainer).
- Prompt injection from file contents can still steer the model. Mitigations: approvals, workspace confinement, no network tools.
- The bridge has no auth token. Any local process can call `127.0.0.1:1421`. Fine for a dev preview; the Tauri IPC path removes that HTTP surface.
- The UI renders model output as plain text (no HTML/markdown rendering), so there is no XSS through model output.
