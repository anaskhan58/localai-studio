import { useCallback, useEffect, useRef, useState } from "react";
import { backend, Conversation, GenOptions, Message, ModelInfo, Stats } from "./lib/backend";
import { AgentPanel } from "./components/AgentPanel";
import { MetricsPanel } from "./components/MetricsPanel";
import { SettingsPanel, Settings, loadSettings, saveSettings } from "./components/SettingsPanel";

type Tab = "chat" | "agent" | "metrics" | "settings";

export default function App() {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [tab, setTab] = useState<Tab>("chat");
  const [health, setHealth] = useState<{ ok: boolean; version?: string; error?: string } | null>(null);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [model, setModel] = useState<string>(settings.defaultModel);
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [active, setActive] = useState<number | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastStats, setLastStats] = useState<Stats | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const cancelRef = useRef<null | (() => unknown)>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => { document.documentElement.dataset.theme = settings.theme; saveSettings(settings); }, [settings]);

  const refresh = useCallback(async () => {
    const h = await backend.health().catch((e) => ({ ok: false, error: String(e) }));
    setHealth(h);
    if (h.ok) {
      const ms = await backend.listModels();
      // Embedding-only models cannot chat; hide them from the chat selector.
      const chat = ms.filter((m) => !/embed/i.test(m.name));
      setModels(chat);
      let chosen = "";
      setModel((cur) => (chosen = chat.some((m) => m.name === cur) ? cur : chat[0]?.name ?? cur));
      // Warm-up: load the model into RAM now so the first reply doesn't wait ~25 s.
      setTimeout(() => { if (chosen) backend.loadModel(chosen).catch(() => {}); }, 0);
    }
    setConvs(await backend.listConversations().catch(() => []));
  }, []);

  useEffect(() => { refresh(); const t = setInterval(() => backend.health().then(setHealth).catch(() => setHealth({ ok: false })), 10000); return () => clearInterval(t); }, [refresh]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages]);

  async function openConv(id: number) {
    setActive(id); setError(null); setTab("chat"); setSidebarOpen(false);
    setMessages(await backend.getMessages(id));
    const c = convs.find((c) => c.id === id); if (c) setModel(c.model);
  }

  function newChat() { setActive(null); setMessages([]); setError(null); setTab("chat"); setSidebarOpen(false); }

  async function deleteConv(id: number) {
    await backend.deleteConversation(id);
    if (active === id) newChat();
    setConvs(await backend.listConversations());
  }

  async function send() {
    const content = input.trim();
    if (!content || busy || !model) return;
    setError(null); setInput(""); setBusy(true);
    let convId = active;
    if (convId == null) {
      const c = await backend.createConversation(content.slice(0, 40), model);
      convId = c.id; setActive(c.id);
    }
    setMessages((m) => [...m, { role: "user", content }, { role: "assistant", content: "" }]);
    const options: GenOptions = { temperature: settings.temperature, top_p: settings.topP, num_ctx: settings.numCtx, num_predict: settings.numPredict };
    const { cancel, done } = backend.chat({ conversationId: convId, model, content, system: settings.systemPrompt || undefined, options }, (e) => {
      if (e.type === "token") setMessages((m) => { const c = [...m]; const last = c[c.length - 1]; c[c.length - 1] = { ...last, content: last.content + e.text }; return c; });
      else if (e.type === "done") { setLastStats(e.stats); setMessages((m) => { const c = [...m]; c[c.length - 1] = { ...c[c.length - 1], stats: e.stats }; return c; }); }
      else if (e.type === "cancelled") setMessages((m) => { const c = [...m]; c[c.length - 1] = { ...c[c.length - 1], content: c[c.length - 1].content + "\n\n[generation cancelled]" }; return c; });
      else if (e.type === "error") setError(e.message);
    });
    cancelRef.current = cancel;
    await done;
    cancelRef.current = null; setBusy(false);
    setConvs(await backend.listConversations());
  }

  return (
    <div className="app">
      <aside className={`sidebar ${sidebarOpen ? "open" : ""}`}>
        <div className="brand">◆ LocalAI Studio</div>
        <button className="primary" onClick={newChat}>+ New chat</button>
        <nav className="tabs">
          {(["chat", "agent", "metrics", "settings"] as Tab[]).map((t) => (
            <button key={t} className={tab === t ? "active" : ""} onClick={() => { setTab(t); setSidebarOpen(false); }}>
              {{ chat: "💬 Chat", agent: "🛠 Coding agent", metrics: "📊 Performance", settings: "⚙ Settings" }[t]}
            </button>
          ))}
        </nav>
        <div className="conv-list">
          <div className="label">Conversations</div>
          {convs.length === 0 && <div className="muted small">No saved chats yet</div>}
          {convs.map((c) => (
            <div key={c.id} className={`conv ${active === c.id ? "active" : ""}`} onClick={() => openConv(c.id)}>
              <span className="title">{c.title}</span>
              <button className="icon" title="Delete" onClick={(e) => { e.stopPropagation(); deleteConv(c.id); }}>✕</button>
            </div>
          ))}
        </div>
        <div className="footer small muted">{backend.mode}</div>
      </aside>

      <main className="main">
        <header className="topbar">
          <button className="icon menu" onClick={() => setSidebarOpen((o) => !o)}>☰</button>
          <select value={model} onChange={(e) => setModel(e.target.value)} disabled={busy} aria-label="Model">
            {models.length === 0 && <option value="">No models found</option>}
            {models.map((m) => <option key={m.name} value={m.name}>{m.name} · {m.details.parameter_size} · {m.details.quantization_level}</option>)}
          </select>
          <span className={`status ${health?.ok ? "ok" : "bad"}`} title={health?.error}>
            ● {health == null ? "checking…" : health.ok ? `Ollama ${health.version}` : "Ollama offline"}
          </span>
          <button className="icon" onClick={() => setSettings((s) => ({ ...s, theme: s.theme === "dark" ? "light" : "dark" }))} title="Toggle theme">
            {settings.theme === "dark" ? "☀" : "☾"}
          </button>
        </header>

        {tab === "chat" && (
          <section className="chat">
            <div className="messages">
              {messages.length === 0 && (
                <div className="empty">
                  <h2>Private, local AI</h2>
                  <p className="muted">Every token is generated on this machine by Ollama. Nothing leaves localhost.</p>
                  {!health?.ok && health && <p className="err">Ollama is not reachable. Start it with <code>ollama serve</code>.</p>}
                </div>
              )}
              {messages.map((m, i) => (
                <div key={i} className={`msg ${m.role}`}>
                  <div className="bubble">{m.content || (busy && i === messages.length - 1 ? <span className="typing">Thinking… (if the model isn't loaded yet, the first reply can take ~25 s on this CPU)</span> : "")}</div>
                  {m.stats && !m.stats.cancelled && m.stats.tokens_per_sec != null && (
                    <div className="stats small muted">
                      {m.stats.output_tokens} tok · {m.stats.tokens_per_sec?.toFixed(1)} tok/s · TTFT {((m.stats.ttft_ms ?? 0) / 1000).toFixed(2)}s · load {((m.stats.load_ms ?? 0) / 1000).toFixed(2)}s · total {((m.stats.total_ms ?? 0) / 1000).toFixed(1)}s
                    </div>
                  )}
                </div>
              ))}
              {error && <div className="err">⚠ {error}</div>}
              <div ref={endRef} />
            </div>
            <div className="composer">
              <textarea value={input} placeholder={model ? `Message ${model}…  (Enter to send, Shift+Enter for newline)` : "No model available"}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }} rows={2} />
              {busy ? <button className="danger" onClick={() => cancelRef.current?.()}>■ Stop</button>
                : <button className="primary" onClick={send} disabled={!input.trim() || !model || !health?.ok}>Send</button>}
            </div>
          </section>
        )}
        {tab === "agent" && <AgentPanel model={model} />}
        {tab === "metrics" && <MetricsPanel model={model} models={models} lastStats={lastStats} />}
        {tab === "settings" && <SettingsPanel settings={settings} onChange={setSettings} />}
      </main>
    </div>
  );
}
