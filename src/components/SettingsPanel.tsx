export interface Settings {
  theme: "light" | "dark";
  defaultModel: string;
  temperature: number;
  topP: number;
  numCtx: number;
  numPredict: number;
  systemPrompt: string;
}

const DEFAULTS: Settings = {
  theme: "dark", defaultModel: "llama3.2:latest", temperature: 0.7, topP: 0.9, numCtx: 4096, numPredict: 512,
  systemPrompt: "You are a helpful, concise assistant running fully offline.",
};

export function loadSettings(): Settings {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem("localai.settings") || "{}") }; } catch { return DEFAULTS; }
}
export function saveSettings(s: Settings) { try { localStorage.setItem("localai.settings", JSON.stringify(s)); } catch {} }

export function SettingsPanel({ settings, onChange }: { settings: Settings; onChange: (s: Settings) => void }) {
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => onChange({ ...settings, [k]: v });
  const num = (k: "temperature" | "topP" | "numCtx" | "numPredict", label: string, min: number, max: number, step: number, help: string) => (
    <label className="field">
      <span>{label}: <b>{settings[k]}</b></span>
      <input type="range" min={min} max={max} step={step} value={settings[k]} onChange={(e) => set(k, Number(e.target.value))} />
      <small className="muted">{help}</small>
    </label>
  );
  return (
    <section className="panel">
      <h2>Settings</h2>
      <label className="field"><span>Theme</span>
        <select value={settings.theme} onChange={(e) => set("theme", e.target.value as Settings["theme"])}><option value="dark">Dark</option><option value="light">Light</option></select>
      </label>
      {num("temperature", "Temperature", 0, 2, 0.05, "Randomness of sampling. 0 = deterministic-ish, higher = more creative.")}
      {num("topP", "Top-p", 0.05, 1, 0.05, "Nucleus sampling: only sample from tokens covering this probability mass.")}
      {num("numCtx", "Context window (num_ctx)", 512, 16384, 512, "Tokens the model can see at once. Bigger = more RAM (KV cache).")}
      {num("numPredict", "Max output tokens (num_predict)", 32, 4096, 32, "Upper bound on generated tokens per reply.")}
      <label className="field"><span>System prompt</span>
        <textarea rows={4} value={settings.systemPrompt} onChange={(e) => set("systemPrompt", e.target.value)} />
      </label>
      <button onClick={() => onChange(DEFAULTS)}>Reset to defaults</button>
    </section>
  );
}
