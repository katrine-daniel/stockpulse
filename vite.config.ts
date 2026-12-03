import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// The web app lives in web/; the Fastify API in src/ is started separately (npm run dev runs both).
// Production builds are served from https://katrine-daniel.github.io/stockpulse/, so the base path
// is /stockpulse/. Override with VITE_BASE (e.g. "/") to host it somewhere else.
export default defineConfig(({ command }) => ({
  root: "web",
  base: command === "build" ? (process.env.VITE_BASE ?? "/stockpulse/") : "/",
  plugins: [react(), tailwindcss()],
  server: { port: 5173, strictPort: true },
  preview: { port: 4173 },
  build: { outDir: "../dist", emptyOutDir: true },
}));
