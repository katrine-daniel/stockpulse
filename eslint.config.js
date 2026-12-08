// ESLint flat config: `npm run lint` (CI fails on any error or warning).
// typescript-eslint for all TypeScript, the React hooks rules for the web app.
// Type checking itself is done by `npm run typecheck`, so these rules don't need type information.
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";

export default tseslint.config(
  { ignores: ["dist/", "data/", "node_modules/", "web/node_modules/", "stockpulse/", "pickproof.html", "*.onefinerate.com/"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      // Unused names are already errors in tsc (noUnusedLocals/Parameters); allow `_`-prefixed ones here too.
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" }],
      eqeqeq: ["error", "smart"],
    },
  },
  {
    files: ["web/src/**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    // The classic hooks rules. The React Compiler rules in the plugin's "recommended" set (purity, refs,
    // set-state-in-effect …) target compiler-optimised code; this app doesn't use the compiler.
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      // The CLI scripts and the server print to the console on purpose; the browser app shouldn't.
      "no-console": ["error", { allow: ["warn", "error"] }],
    },
  },
);
