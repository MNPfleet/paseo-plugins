import { defineConfig } from "vitest/config";

// Exclude dist/ explicitly: `npm run build` emits compiled JS (including
// stale test copies) under dist/, and vitest must only ever run the source
// tests in test/. Without this, `npm test` after a build double-counts
// every test (28 files / 156 tests instead of 14 files / 78 tests).
export default defineConfig({
  test: {
    exclude: ["**/node_modules/**", "**/dist/**"],
  },
});
