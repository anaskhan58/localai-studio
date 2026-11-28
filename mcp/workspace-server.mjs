// Minimal MCP server (stdio, JSON-RPC 2.0, newline-delimited) exposing ONE read-only tool:
//   analyze_workspace { path } -> file counts by type, total size, largest files.
// Hand-written (no SDK) so every protocol message is visible for learning.
// Usage: node mcp/workspace-server.mjs <allowedRoot>     (paths outside allowedRoot are refused)
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { safeResolve } from "../dev-bridge/agent.mjs";

const ROOT = path.resolve(process.argv[2] || process.cwd());
const SKIP = new Set(["node_modules", ".git", "target", "dist"]);

function analyze(dir) {
  const byExt = {}; const files = []; let total = 0;
  const walk = (d, depth) => {
    if (depth > 6 || files.length > 5000) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (SKIP.has(e.name)) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (e.isFile()) {
        const size = fs.statSync(p).size; total += size;
        const ext = path.extname(e.name).toLowerCase() || "(none)";
        byExt[ext] = (byExt[ext] || 0) + 1;
        files.push({ file: path.relative(dir, p), size });
      }
    }
  };
  walk(dir, 0);
  return { root: dir, files: files.length, total_bytes: total,
    by_extension: Object.fromEntries(Object.entries(byExt).sort((a, b) => b[1] - a[1])),
    largest: files.sort((a, b) => b.size - a.size).slice(0, 5) };
}

const TOOL = { name: "analyze_workspace", description: "Read-only summary of a folder: file types, sizes, largest files",
  inputSchema: { type: "object", properties: { path: { type: "string", description: "relative to allowed root" } } } };

const reply = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
const fail = (id, code, message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }) + "\n");

readline.createInterface({ input: process.stdin }).on("line", (line) => {
  let msg; try { msg = JSON.parse(line); } catch { return fail(null, -32700, "Parse error"); }
  const { id, method, params } = msg;
  if (id === undefined) return; // notification (e.g. notifications/initialized)
  try {
    if (method === "initialize") return reply(id, { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "localai-workspace", version: "0.1.0" } });
    if (method === "tools/list") return reply(id, { tools: [TOOL] });
    if (method === "tools/call") {
      if (params?.name !== TOOL.name) return fail(id, -32602, "Unknown tool");
      const dir = safeResolve(ROOT, params.arguments?.path || ".");
      return reply(id, { content: [{ type: "text", text: JSON.stringify(analyze(dir), null, 2) }] });
    }
    fail(id, -32601, `Method not found: ${method}`);
  } catch (e) {
    reply(id, { isError: true, content: [{ type: "text", text: String(e.message) }] });
  }
});
