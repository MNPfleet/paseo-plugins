import path from "node:path";
import { defineConfig } from "vitest/config";

// Test-only: map react-native (Flow syntax, unparseable by vitest) to a stub.
// The Paseo host bundler resolves the real package; this file is dev-only.
export default defineConfig({
  test: {
    alias: {
      "react-native": path.resolve(__dirname, "tests/stubs/react-native.ts"),
    },
  },
});
