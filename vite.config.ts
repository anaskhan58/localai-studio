import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Port 1420 is the Tauri convention. In browser-preview mode the React app talks to
// the Node dev bridge (dev-bridge/server.mjs) on 1421, proxied under /bridge.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    // Don't reload the app when docs, data or Rust files change.
    watch: { ignored: ["**/docs/**", "**/data/**", "**/src-tauri/**", "**/sandbox-workspace/**"] },
    proxy: { "/bridge": { target: "http://127.0.0.1:1421", rewrite: (p) => p.replace(/^\/bridge/, "") } },
  },
});
