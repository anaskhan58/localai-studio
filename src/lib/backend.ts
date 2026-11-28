// One interface, two transports:
//  * Desktop (Tauri): invoke() Rust commands; streaming via a Tauri v2 Channel.
//  * Browser preview: HTTP + NDJSON to the Node dev bridge (dev-bridge/server.mjs).
// React components only ever import `backend` and never know which transport is active.
import { invoke, Channel } from "@tauri-apps/api/core";

export interface ModelInfo {
  name: string;
  size: number;
  details: { family: string; parameter_size: string; quantization_level: string };
}
export interface Conversation { id: number; title: string; model: string; created_at: number; updated_at: number }
export interface Stats {
  model?: string; ttft_ms?: number | null; wall_ms?: number; load_ms?: number;
  prompt_tokens?: number; prompt_eval_ms?: number; output_tokens?: number; eval_ms?: number;
  total_ms?: number; tokens_per_sec?: number; prompt_tokens_per_sec?: number; cancelled?: boolean;
}
export interface Message { id?: number; role: "user" | "assistant" | "system"; content: string; stats?: Stats | null }
export interface GenOptions { temperature: number; top_p: number; num_ctx: number; num_predict: number; seed?: number }
export type ChatEvent =
  | { type: "token"; text: string }
  | { type: "done"; stats: Stats }
  | { type: "cancelled" }
  | { type: "error"; message: string };
export type AgentEvent =
  | { type: "step"; step: number }
  | { type: "tool_call"; name: string; args: Record<string, unknown> }
  | { type: "tool_result"; name: string; result: string }
  | { type: "approval_required"; approvalId: string; kind: "write_file" | "run_command"; path?: string; diff?: string; command?: string; isNew?: boolean }
  | { type: "final"; content: string; steps: number }
  | { type: "cancelled"; message?: string }
  | { type: "error"; message: string };

export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
const B = "/bridge";

async function http<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(B + path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
  return data as T;
}

async function streamNdjson<E>(path: string, body: unknown, onEvent: (e: E) => void, signal: AbortSignal) {
  const r = await fetch(B + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
  if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      if (line.trim()) onEvent(JSON.parse(line));
    }
  }
}

const rid = () => Math.random().toString(36).slice(2);

export const backend = {
  mode: isTauri ? "Desktop (Tauri + Rust)" : "Browser preview (Node dev bridge)",
  health: (): Promise<{ ok: boolean; version?: string; error?: string }> =>
    isTauri ? invoke("ollama_health") : http("GET", "/health"),
  listModels: (): Promise<ModelInfo[]> => (isTauri ? invoke("list_models") : http("GET", "/models")),
  runningModels: (): Promise<{ name: string; size: number; size_vram: number }[]> =>
    isTauri ? invoke("running_models") : http("GET", "/ps"),
  loadModel: (model: string): Promise<{ load_ms: number; wall_ms: number }> =>
    isTauri ? invoke("load_model", { model }) : http("POST", "/models/load", { model }),
  unloadModel: (model: string) => (isTauri ? invoke("unload_model", { model }) : http("POST", "/models/unload", { model })),
  listConversations: (): Promise<Conversation[]> => (isTauri ? invoke("list_conversations") : http("GET", "/conversations")),
  createConversation: (title: string, model: string): Promise<Conversation> =>
    isTauri ? invoke("create_conversation", { title, model }) : http("POST", "/conversations", { title, model }),
  renameConversation: (id: number, title: string) =>
    isTauri ? invoke("rename_conversation", { id, title }) : http("POST", "/conversations/rename", { id, title }),
  deleteConversation: (id: number) => (isTauri ? invoke("delete_conversation", { id }) : http("POST", "/conversations/delete", { id })),
  getMessages: (conversationId: number): Promise<Message[]> =>
    isTauri ? invoke("get_messages", { conversationId }) : http("POST", "/messages", { conversationId }),

  /** Starts a streamed chat; returns a cancel function and a completion promise. */
  chat(req: { conversationId: number; model: string; content: string; system?: string; options: GenOptions }, onEvent: (e: ChatEvent) => void) {
    const requestId = rid();
    if (isTauri) {
      const ch = new Channel<ChatEvent>();
      ch.onmessage = onEvent;
      const done = invoke("chat_stream", { req: { ...req, requestId }, onEvent: ch }).then(() => undefined);
      return { cancel: () => invoke("cancel_chat", { requestId }), done };
    }
    const ctrl = new AbortController();
    const done = streamNdjson<ChatEvent>("/chat", { ...req, requestId }, onEvent, ctrl.signal).catch((e) => {
      if (ctrl.signal.aborted) onEvent({ type: "cancelled" });
      else onEvent({ type: "error", message: String(e.message || e) });
    });
    return { cancel: async () => { await http("POST", "/chat/cancel", { requestId }).catch(() => {}); ctrl.abort(); }, done };
  },

  agentRun(req: { model: string; workspace: string; task: string }, onEvent: (e: AgentEvent) => void) {
    const runId = rid();
    if (isTauri) {
      // Agent loop is implemented in the dev bridge only; see PROGRESS.md.
      onEvent({ type: "error", message: "Coding agent is not yet ported to the Rust backend (browser preview only)." });
      return { runId, cancel: async () => {}, done: Promise.resolve() };
    }
    const ctrl = new AbortController();
    const done = streamNdjson<AgentEvent>("/agent/run", { ...req, runId }, onEvent, ctrl.signal).catch((e) => {
      if (!ctrl.signal.aborted) onEvent({ type: "error", message: String(e.message || e) });
    });
    return { runId, cancel: async () => { await http("POST", "/agent/cancel", { runId }).catch(() => {}); ctrl.abort(); }, done };
  },
  agentApprove: (runId: string, approvalId: string, approved: boolean) =>
    http("POST", "/agent/approve", { runId, approvalId, approved }),
};
