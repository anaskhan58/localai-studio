// Benchmark: identical prompt across installed chat models; cold (unloaded) then warm runs.
// Run: node scripts/benchmark.mjs   -> prints a markdown table (real measurements only)
import { listModels, unloadModel, chatStream, runningModels } from "../dev-bridge/ollama.mjs";

const PROMPT = "Write a Python function that checks whether a string is a palindrome. Keep it short.";
const OPTS = { temperature: 0, num_predict: 128, seed: 42 };
const models = (await listModels()).filter((m) => !/embed/i.test(m.name)).map((m) => m.name);
const rows = [];
for (const model of models) {
  await unloadModel(model);
  for (const phase of ["cold", "warm"]) {
    const s = await chatStream({ model, messages: [{ role: "user", content: PROMPT }], options: OPTS, onToken() {} });
    const ps = (await runningModels()).find((m) => m.name === model);
    rows.push({ model, phase, ...s, mem_gb: ps ? ps.size / 1e9 : null, vram_gb: ps ? ps.size_vram / 1e9 : null });
  }
}
const f = (x, d = 2) => (x == null ? "–" : Number(x).toFixed(d));
console.log(`Prompt: "${PROMPT}"  options: ${JSON.stringify(OPTS)}\n`);
console.log("| Model | Run | Load (s) | TTFT (s) | Prompt tok | Prompt tok/s | Output tok | Output tok/s | Total (s) | Mem (GB) | VRAM (GB) |");
console.log("|---|---|---|---|---|---|---|---|---|---|---|");
for (const r of rows)
  console.log(`| ${r.model} | ${r.phase} | ${f(r.load_ms / 1000)} | ${f(r.ttft_ms / 1000)} | ${r.prompt_tokens} | ${f(r.prompt_tokens_per_sec, 1)} | ${r.output_tokens} | ${f(r.tokens_per_sec)} | ${f(r.total_ms / 1000)} | ${f(r.mem_gb)} | ${f(r.vram_gb)} |`);
