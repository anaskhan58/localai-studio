import { useEffect, useState } from "react";
import { backend, ModelInfo, Stats } from "../lib/backend";

const s = (ms?: number | null) => (ms == null ? "–" : `${(ms / 1000).toFixed(2)} s`);

export function MetricsPanel({ model, models, lastStats }: { model: string; models: ModelInfo[]; lastStats: Stats | null }) {
  const [running, setRunning] = useState<{ name: string; size: number; size_vram: number }[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [loadResult, setLoadResult] = useState<string | null>(null);
  const refresh = () => backend.runningModels().then(setRunning).catch(() => setRunning([]));
  useEffect(() => { refresh(); const t = setInterval(refresh, 5000); return () => clearInterval(t); }, []);

  async function load() {
    setBusy("load"); setLoadResult(null);
    try { const r = await backend.loadModel(model); setLoadResult(`Loaded ${model}: Ollama load_duration ${s(r.load_ms)}, wall ${s(r.wall_ms)}`); }
    catch (e) { setLoadResult(`Load failed: ${e}`); }
    setBusy(null); refresh();
  }
  async function unload() { setBusy("unload"); await backend.unloadModel(model).catch(() => {}); setBusy(null); refresh(); }

  return (
    <section className="panel">
      <h2>Performance</h2>
      <h3>Last generation {lastStats?.model && <span className="muted small">({lastStats.model})</span>}</h3>
      {!lastStats ? <p className="muted">Send a chat message to capture real inference statistics.</p> : (
        <div className="cards">
          <div className="card"><b>{s(lastStats.ttft_ms)}</b><span>Time to first token</span></div>
          <div className="card"><b>{lastStats.tokens_per_sec?.toFixed(2)}</b><span>Output tokens / s</span></div>
          <div className="card"><b>{lastStats.prompt_tokens_per_sec?.toFixed(1)}</b><span>Prompt tokens / s</span></div>
          <div className="card"><b>{s(lastStats.load_ms)}</b><span>Model load</span></div>
          <div className="card"><b>{lastStats.prompt_tokens} → {lastStats.output_tokens}</b><span>Prompt → output tokens</span></div>
          <div className="card"><b>{s(lastStats.total_ms)}</b><span>Total duration</span></div>
        </div>
      )}
      <h3>Loaded models (memory)</h3>
      {running.length === 0 ? <p className="muted">No model is resident in memory.</p> : (
        <table><thead><tr><th>Model</th><th>Total memory</th><th>On GPU (VRAM)</th></tr></thead>
          <tbody>{running.map((r) => <tr key={r.name}><td>{r.name}</td><td>{(r.size / 1e9).toFixed(2)} GB</td><td>{(r.size_vram / 1e9).toFixed(2)} GB {r.size_vram === 0 && "(CPU only)"}</td></tr>)}</tbody>
        </table>
      )}
      <div className="row">
        <button onClick={load} disabled={!!busy || !model}>{busy === "load" ? "Loading…" : `Load ${model}`}</button>
        <button onClick={unload} disabled={!!busy || !model}>{busy === "unload" ? "Unloading…" : "Unload"}</button>
      </div>
      {loadResult && <p className="small">{loadResult}</p>}
      <h3>Installed chat models</h3>
      <table><thead><tr><th>Name</th><th>Params</th><th>Quantization</th><th>Disk</th></tr></thead>
        <tbody>{models.map((m) => <tr key={m.name}><td>{m.name}</td><td>{m.details.parameter_size}</td><td>{m.details.quantization_level}</td><td>{(m.size / 1e9).toFixed(2)} GB</td></tr>)}</tbody>
      </table>
    </section>
  );
}
