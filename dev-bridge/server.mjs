// Browser-preview backend ("dev bridge").
// It exposes the SAME command surface as the Rust/Tauri backend (src-tauri/src/lib.rs),
// but over localhost HTTP + NDJSON streaming, so the React UI runs in a normal browser
// while the native Rust toolchain is unavailable. Binds to 127.0.0.1 only.
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as ollama from "./ollama.mjs";
import { openDb } from "./db.mjs";
import { runAgent } from "./agent.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.BRIDGE_PORT || 1421);
export const db = openDb(process.env.LOCALAI_DB || path.join(ROOT, "data", "localai.db"));

const activeChats = new Map(); // requestId -> AbortController
const agents = new Map(); // runId -> { abort, pending: Map(approvalId -> resolve) }

const readBody = (req) =>
  new Promise((res, rej) => {
    let s = "";
    req.on("data", (c) => (s += c));
    req.on("end", () => { try { res(s ? JSON.parse(s) : {}); } catch (e) { rej(e); } });
  });

const send = (res, code, obj) => {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(obj));
};

function ndjson(res) {
  res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-cache" });
  return (ev) => res.write(JSON.stringify(ev) + "\n");
}

const routes = {
  "GET /health": async () => ollama.health(),
  "GET /models": async () => ollama.listModels(),
  "GET /ps": async () => ollama.runningModels(),
  "POST /models/unload": async (b) => ollama.unloadModel(b.model),
  "POST /models/load": async (b) => {
    const t = performance.now();
    const r = await ollama.loadModel(b.model);
    return { load_ms: r.load_duration / 1e6, wall_ms: performance.now() - t };
  },
  "GET /conversations": async () => db.listConversations(),
  "POST /conversations": async (b) => db.createConversation(b.title || "New chat", b.model),
  "POST /conversations/rename": async (b) => (db.renameConversation(b.id, b.title), { ok: true }),
  "POST /conversations/delete": async (b) => (db.deleteConversation(b.id), { ok: true }),
  "POST /messages": async (b) => db.getMessages(b.conversationId),
  "POST /chat/cancel": async (b) => {
    activeChats.get(b.requestId)?.abort();
    return { ok: activeChats.has(b.requestId) };
  },
  "POST /agent/approve": async (b) => {
    const run = agents.get(b.runId);
    const resolve = run?.pending.get(b.approvalId);
    if (!resolve) return { ok: false };
    run.pending.delete(b.approvalId);
    resolve(!!b.approved);
    return { ok: true };
  },
  "POST /agent/cancel": async (b) => {
    const run = agents.get(b.runId);
    if (run) { run.abort.abort(); for (const r of run.pending.values()) r(false); }
    return { ok: !!run };
  },
};

async function handleChat(req, res) {
  const b = await readBody(req);
  const emit = ndjson(res);
  const ctrl = new AbortController();
  activeChats.set(b.requestId, ctrl);
  res.on("close", () => { if (!res.writableEnded) ctrl.abort(); });
  let text = "";
  try {
    db.addMessage(b.conversationId, "user", b.content);
    const history = db.getMessages(b.conversationId).map(({ role, content }) => ({ role, content }));
    const messages = b.system ? [{ role: "system", content: b.system }, ...history] : history;
    const stats = await ollama.chatStream({
      model: b.model, messages, options: b.options, signal: ctrl.signal,
      onToken: (t) => { text += t; emit({ type: "token", text: t }); },
    });
    db.addMessage(b.conversationId, "assistant", text, { ...stats, model: b.model });
    emit({ type: "done", stats: { ...stats, model: b.model } });
  } catch (e) {
    const cancelled = ctrl.signal.aborted;
    if (text) db.addMessage(b.conversationId, "assistant", text + (cancelled ? "\n\n[generation cancelled]" : ""), { cancelled, model: b.model });
    emit(cancelled ? { type: "cancelled" } : { type: "error", message: String(e.message || e) });
  } finally {
    activeChats.delete(b.requestId);
    res.end();
  }
}

async function handleAgent(req, res) {
  const b = await readBody(req);
  const emit = ndjson(res);
  const abort = new AbortController();
  const run = { abort, pending: new Map() };
  agents.set(b.runId, run);
  res.on("close", () => { if (!res.writableEnded) abort.abort(); });
  let n = 0;
  const approve = (request) =>
    new Promise((resolve) => {
      if (abort.signal.aborted) return resolve(false);
      const approvalId = `a${++n}`;
      run.pending.set(approvalId, resolve);
      emit({ type: "approval_required", approvalId, ...request });
    });
  try {
    await runAgent({ model: b.model, workspace: b.workspace, task: b.task, emit, approve, signal: abort.signal });
  } catch (e) {
    emit({ type: abort.signal.aborted ? "cancelled" : "error", message: String(e.message || e) });
  } finally {
    agents.delete(b.runId);
    res.end();
  }
}

export const server = http.createServer(async (req, res) => {
  const key = `${req.method} ${req.url.split("?")[0]}`;
  try {
    if (key === "POST /chat") return await handleChat(req, res);
    if (key === "POST /agent/run") return await handleAgent(req, res);
    const fn = routes[key];
    if (!fn) return send(res, 404, { error: `No route ${key}` });
    const body = req.method === "POST" ? await readBody(req) : {};
    send(res, 200, await fn(body));
  } catch (e) {
    send(res, 500, { error: String(e.message || e) });
  }
});

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  server.listen(PORT, "127.0.0.1", () => console.log(`LocalAI dev bridge on http://127.0.0.1:${PORT}`));
}
