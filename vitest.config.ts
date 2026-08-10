import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@": resolve(__dirname, "./src"),
    },
  },
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    coverage: {
      provider: "v8",
      // Scoped to the modules the suite actually exercises.
      include: [
        "src/lib/engines/inventory-engine.ts",
        "src/lib/engines/finance-engine.ts",
        "src/lib/auth.ts",
      ],
      reporter: ["text", "html"],
    },
  },
});
