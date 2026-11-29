import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles.css";
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "./lib/backend";

// Desktop only: forward webview errors to the terminal running `pnpm tauri dev`.
if (isTauri) {
  const send = (level: string, message: string) => invoke("frontend_log", { level, message }).catch(() => {});
  window.addEventListener("error", (e) => send("error", `${e.message} @ ${e.filename}:${e.lineno}`));
  window.addEventListener("unhandledrejection", (e) => send("rejection", String(e.reason?.stack || e.reason)));
  const origError = console.error;
  console.error = (...a: unknown[]) => { send("console.error", a.map(String).join(" ")); origError(...a); };
  send("info", "webview loaded, Tauri transport active");
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
