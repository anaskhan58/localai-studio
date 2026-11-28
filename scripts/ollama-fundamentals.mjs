// Ollama fundamentals experiment: discovery, model metadata, streaming, real timing stats.
// Run: node scripts/ollama-fundamentals.mjs [model]
const BASE = process.env.OLLAMA_HOST || "http://127.0.0.1:11434";
const model = process.argv[2] || "llama3.2:latest";

const j = (p, body) =>
  fetch(BASE + p, body ? { method: "POST", body: JSON.stringify(body) } : {}).then((r) => r.json());

console.log("== 1. Model discovery (GET /api/tags) ==");
const tags = await j("/api/tags");
for (const m of tags.models)
  console.log(`  ${m.name}  ${(m.size / 1e9).toFixed(2)} GB  family=${m.details.family} params=${m.details.parameter_size} quant=${m.details.quantization_level}`);

console.log(`\n== 2. Model metadata (POST /api/show ${model}) ==`);
const show = await j("/api/show", { model });
const info = show.model_info || {};
const arch = info["general.architecture"];
console.log(`  architecture=${arch} params=${info["general.parameter_count"]} context_length=${info[`${arch}.context_length`]}`);
console.log(`  embedding_length=${info[`${arch}.embedding_length`]} layers=${info[`${arch}.block_count`]} vocab=${info["tokenizer.ggml.tokens"]?.length ?? "n/a"}`);

console.log("\n== 3. Unload, then cold streaming generation (POST /api/generate) ==");
await j("/api/generate", { model, keep_alive: 0 }); // unload
const t0 = performance.now();
let ttft = null, final = null, text = "";
const res = await fetch(BASE + "/api/generate", {
  method: "POST",
  body: JSON.stringify({ model, prompt: "Explain quantization in LLMs in two sentences.", stream: true, options: { temperature: 0.2, num_predict: 120 } }),
});
const reader = res.body.getReader();
const dec = new TextDecoder();
let buf = "";
for (;;) {
  const { done, value } = await reader.read();
  if (done) break;
  buf += dec.decode(value, { stream: true });
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    const c = JSON.parse(line);
    if (c.response && ttft === null) ttft = performance.now() - t0;
    text += c.response || "";
    if (c.done) final = c;
  }
}
console.log("  output:", text.trim().replace(/\s+/g, " "));
const ns = 1e9;
console.log(`  wall-clock TTFT (incl. load)  = ${(ttft / 1000).toFixed(2)} s`);
console.log(`  load_duration                 = ${(final.load_duration / ns).toFixed(2)} s`);
console.log(`  prompt tokens / eval          = ${final.prompt_eval_count} tok in ${(final.prompt_eval_duration / ns).toFixed(2)} s`);
console.log(`  output tokens                 = ${final.eval_count}`);
console.log(`  generation speed              = ${(final.eval_count / (final.eval_duration / ns)).toFixed(2)} tok/s`);
console.log(`  total_duration                = ${(final.total_duration / ns).toFixed(2)} s`);

console.log("\n== 4. Loaded models (GET /api/ps) ==");
const ps = await j("/api/ps");
for (const m of ps.models) console.log(`  ${m.name} size_vram=${(m.size_vram / 1e9).toFixed(2)} GB total=${(m.size / 1e9).toFixed(2)} GB`);
