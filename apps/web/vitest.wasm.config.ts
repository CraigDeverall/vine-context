// vine's own model tests with the WASM build of Relate (platform/relate.ts) in
// place of the native one: what the browser runs. From the repo root:
//   npx vitest run --config apps/web/vitest.wasm.config.ts
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { defineConfig } from "vitest/config";

const root = resolve(import.meta.dirname, "../..");
export default defineConfig({
  root,
  resolve: { alias: [{ find: /^\.\/relate\.js$/, replacement: resolve(import.meta.dirname, "platform/relate.ts") }] },
  test: {
    include: ["test/temporal-claims.test.ts", "test/graph-queries.test.ts", "test/embed.test.ts", "test/pack.test.ts"],
    testTimeout: 30_000,
    env: { VINE_NO_OPEN: "1", VINE_AUTO_SHARE: "off", VINE_NO_UPDATE_CHECK: "1", VINE_DATA_DIR: mkdtempSync(join(tmpdir(), "vine-wasm-test-")), VINE_EMBEDDER: "hash" },
  },
});
