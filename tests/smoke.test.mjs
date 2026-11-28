// Smoke tests. Run: pnpm test  (needs Ollama running with llama3.2 for the live tests)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as ollama from "../dev-bridge/ollama.mjs";
import { openDb } from "../dev-bridge/db.mjs";
import { safeResolve, checkCommand, executeTool, lineDiff, parseTextToolCall, PolicyError } from "../dev-bridge/agent.mjs";

const MODEL = process.env.TEST_MODEL || "llama3.2:latest";
const ws = fs.mkdtempSync(path.join(os.tmpdir(), "localai-ws-"));
fs.writeFileSync(path.join(ws, "a.txt"), "hello\n");

test("Ollama connectivity", async () => {
  const h = await ollama.health();
  assert.equal(h.ok, true, h.error);
});

test("Model discovery returns installed models", async () => {
  const models = await ollama.listModels();
  assert.ok(models.some((m) => m.name === MODEL), `expected ${MODEL}`);
});

test("Streaming chat generation produces multiple chunks and stats", async () => {
  let chunks = 0, text = "";
  const stats = await ollama.chatStream({
    model: MODEL, messages: [{ role: "user", content: "Reply with exactly: OK" }],
    options: { temperature: 0, num_predict: 8 }, onToken: (t) => { chunks++; text += t; },
  });
  assert.ok(chunks >= 1 && text.length > 0);
  assert.ok(stats.output_tokens > 0 && stats.tokens_per_sec > 0 && stats.ttft_ms > 0);
});

test("Error handling: unknown model is reported, not crashed", async () => {
  await assert.rejects(ollama.chatStream({ model: "does-not-exist:1b", messages: [{ role: "user", content: "hi" }], onToken() {} }));
});

test("Cancellation aborts an in-flight generation", async () => {
  const ctrl = new AbortController();
  let n = 0;
  const p = ollama.chatStream({ model: MODEL, messages: [{ role: "user", content: "Count from 1 to 200." }], options: { num_predict: 400 },
    signal: ctrl.signal, onToken: () => { if (++n === 3) ctrl.abort(); } });
  await assert.rejects(p, /abort/i);
  assert.ok(n >= 3 && n < 50);
});

test("SQLite persistence: conversations, messages, cascade delete", () => {
  const db = openDb(":memory:");
  const c = db.createConversation("t", MODEL);
  db.addMessage(c.id, "user", "hi");
  db.addMessage(c.id, "assistant", "hello", { tokens_per_sec: 5 });
  const msgs = db.getMessages(c.id);
  assert.equal(msgs.length, 2);
  assert.equal(msgs[1].stats.tokens_per_sec, 5);
  db.deleteConversation(c.id);
  assert.equal(db.getMessages(c.id).length, 0);
});

test("Workspace path restriction blocks traversal and absolute escapes", () => {
  assert.ok(safeResolve(ws, "a.txt").endsWith("a.txt"));
  assert.throws(() => safeResolve(ws, "../outside.txt"), PolicyError);
  assert.throws(() => safeResolve(ws, "C:\\Windows\\win.ini"), PolicyError);
  assert.throws(() => safeResolve(ws, "sub/../../x"), PolicyError);
});

test("Command policy blocks dangerous commands", () => {
  for (const c of ["rm -rf /", "del /s /q C:\\", "format C:", "curl http://evil", "Remove-Item -Recurse x", "type ..\\secret"])
    assert.throws(() => checkCommand(c), PolicyError, c);
  assert.doesNotThrow(() => checkCommand("dir"));
});

test("Agent permissions: write is NOT performed when user rejects", async () => {
  let asked = null;
  const r = await executeTool(ws, "write_file", { path: "new.txt", content: "x" }, async (req) => { asked = req; return false; });
  assert.equal(asked.kind, "write_file");
  assert.match(r, /REJECTED/);
  assert.equal(fs.existsSync(path.join(ws, "new.txt")), false);
});

test("Agent permissions: approved write happens and diff preview is shown", async () => {
  let diff = "";
  await executeTool(ws, "write_file", { path: "a.txt", content: "hello\nworld\n" }, async (req) => { diff = req.diff; return true; });
  assert.equal(fs.readFileSync(path.join(ws, "a.txt"), "utf8"), "hello\nworld\n");
  assert.match(diff, /\+ world/);
});

test("Agent permissions: shell command requires approval; blocked ones never ask", async () => {
  let asked = 0;
  const r = await executeTool(ws, "run_command", { command: "echo hi" }, async () => { asked++; return false; });
  assert.equal(asked, 1); assert.match(r, /REJECTED/);
  await assert.rejects(executeTool(ws, "run_command", { command: "rm -rf /" }, async () => { asked++; return true; }), PolicyError);
  assert.equal(asked, 1);
});

test("Read-only tools run without approval; traversal via tool is refused", async () => {
  const never = async () => { throw new Error("should not ask"); };
  assert.match(await executeTool(ws, "list_dir", { path: "." }, never), /a\.txt/);
  await assert.rejects(executeTool(ws, "read_file", { path: "../../etc/passwd" }, never), PolicyError);
});

test("Helpers: diff and text tool-call fallback parser", () => {
  assert.equal(lineDiff("a\nb", "a\nc"), "  a\n- b\n+ c");
  assert.equal(parseTextToolCall('{"name":"read_file","parameters":{"path":"x"}}').function.name, "read_file");
  assert.equal(parseTextToolCall('{"name":"rm_everything"}'), null);
});
