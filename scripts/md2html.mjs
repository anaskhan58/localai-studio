import { marked } from "marked";
import fs from "node:fs";
const css = "table{border-collapse:collapse}td,th{border:1px solid #999;padding:4px}pre{background:#f4f4f4;font-family:Consolas,monospace;font-size:10pt}code{font-family:Consolas,monospace}";
for (const f of process.argv.slice(2)) {
  const md = fs.readFileSync(f, "utf8");
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>${marked.parse(md)}</body></html>`;
  fs.writeFileSync(f.replace(/\.md$/, ".html"), html);
}
