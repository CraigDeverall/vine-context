// The browser platform's own tests, run in Node. From the repo root:
//   npx vitest run --config apps/web/vitest.config.ts
import { defineConfig } from "vitest/config";

export default defineConfig({ root: import.meta.dirname, test: { include: ["*.test.ts"], testTimeout: 30_000 } });
