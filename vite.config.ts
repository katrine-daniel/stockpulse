import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// The frontend demo lives in web/. The Fastify API in src/ is separate and optional.
export default defineConfig({
  root: "web",
  plugins: [react(), tailwindcss()],
  server: { port: 5173, open: false },
  build: { outDir: "../dist", emptyOutDir: true },
});
