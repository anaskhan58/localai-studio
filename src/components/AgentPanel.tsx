import { useRef, useState } from "react";
import { AgentEvent, backend } from "../lib/backend";

export function AgentPanel({ model }: { model: string }) {
  const [workspace, setWorkspace] = useState(() => localStorage.getItem("localai.workspace") || "D:\\localai-studio\\sandbox-workspace");
  const [task, setTask] = useState("List the files in the workspace, read notes.txt and summarise it.");
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [running, setRunning] = useState(false);
  const runRef = useRef<{ runId: string; cancel: () => Promise<unknown> } | null>(null);
  const [answered, setAnswered] = useState<Record<string, boolean>>({});

  async function start() {
    try { localStorage.setItem("localai.workspace", workspace); } catch {}
    setEvents([]); setAnswered({}); setRunning(true);
    const run = backend.agentRun({ model, workspace, task }, (e) => setEvents((x) => [...x, e]));
    runRef.current = run;
    await run.done;
    setRunning(false); runRef.current = null;
  }

  async function decide(approvalId: string, ok: boolean) {
    if (!runRef.current) return;
    setAnswered((a) => ({ ...a, [approvalId]: ok }));
    await backend.agentApprove(runRef.current.runId, approvalId, ok);
  }

  return (
    <section className="panel agent">
      <h2>Coding agent <span className="badge">custom tool loop · not Pi</span></h2>
      <p className="muted small">Read-only tools run automatically. File writes and shell commands always need your approval. All paths are confined to the workspace. Max 8 steps.</p>
      <label className="field"><span>Workspace folder (absolute path)</span><input value={workspace} onChange={(e) => setWorkspace(e.target.value)} disabled={running} /></label>
      <label className="field"><span>Task</span><textarea rows={3} value={task} onChange={(e) => setTask(e.target.value)} disabled={running} /></label>
      <div className="row">
        {!running ? <button className="primary" onClick={start} disabled={!model || !task.trim()}>Run agent with {model}</button>
          : <button className="danger" onClick={() => runRef.current?.cancel()}>■ Cancel</button>}
      </div>
      <div className="timeline">
        {events.map((e, i) => {
          switch (e.type) {
            case "step": return <div key={i} className="ev step">Step {e.step} — asking model…</div>;
            case "tool_call": return <div key={i} className="ev call">🔧 <b>{e.name}</b> <code>{JSON.stringify(e.args)}</code></div>;
            case "tool_result": return <details key={i} className="ev result"><summary>↳ result of {e.name}</summary><pre>{e.result}</pre></details>;
            case "approval_required": {
              const a = answered[e.approvalId];
              return (
                <div key={i} className="ev approval">
                  <b>Approval required:</b> {e.kind === "write_file" ? `${e.isNew ? "create" : "modify"} ${e.path}` : <>run <code>{e.command}</code></>}
                  {e.diff && <pre className="diff">{e.diff.split("\n").map((l, j) => <div key={j} className={l[0] === "+" ? "add" : l[0] === "-" ? "del" : ""}>{l}</div>)}</pre>}
                  {a === undefined ? (
                    <div className="row"><button className="primary" onClick={() => decide(e.approvalId, true)}>Approve</button><button className="danger" onClick={() => decide(e.approvalId, false)}>Reject</button></div>
                  ) : <div className="small muted">{a ? "✔ approved" : "✖ rejected"}</div>}
                </div>
              );
            }
            case "final": return <div key={i} className="ev final">✅ {e.content}</div>;
            case "cancelled": return <div key={i} className="ev err">Cancelled.</div>;
            case "error": return <div key={i} className="ev err">⚠ {e.message}</div>;
          }
        })}
      </div>
    </section>
  );
}
