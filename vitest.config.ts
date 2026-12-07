import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// Frontend tests (React components in a simulated browser). The API and logic tests use node:test
// in test/; `npm test` runs both. Tests run without an API URL, so the app starts in offline-demo
// mode unless a test file sets VITE_API_URL itself (see web/src/test/fakeApi.ts).
export default defineConfig({
  root: "web",
  plugins: [react()],
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["src/test/setup.ts"],
    env: { VITE_API_URL: "" },
    restoreMocks: true,
    unstubEnvs: false,
  },
});
