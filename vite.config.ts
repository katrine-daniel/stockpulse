import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { checkWebEnv } from "./scripts/web-env.ts";

// The web app lives in web/; the Fastify API in src/ is started separately (npm run dev runs both).
// Production builds are served from https://katrine-daniel.github.io/stockpulse/, so the base path
// is /stockpulse/. Override with VITE_BASE (e.g. "/") to host it somewhere else.
// VITE_API_URL and VITE_BASE are checked here: an invalid value fails the build (see scripts/web-env.ts).
export default defineConfig(({ command, mode }) => {
  // VITE_* from web/.env* files and the environment (the environment wins).
  const env = loadEnv(mode, "web", "VITE_");
  const { base } = checkWebEnv(env, { production: command === "build" && mode === "production" });
  return {
    root: "web",
    base: command === "build" ? base : "/",
    plugins: [react(), tailwindcss()],
    server: { port: 5173, strictPort: true },
    preview: { port: 4173 },
    build: { outDir: "../dist", emptyOutDir: true },
  };
});
