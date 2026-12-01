// Builds Vine Context for a browser into apps/web/dist: vine's own src/, with
// each Node part it imports pointed at its stand-in in platform/.
//   node apps/web/build.mjs
import { copyFileSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, "package.json"));
const at = (name) => join(here, "platform", name);
const PARTS = {
  "node:crypto": at("crypto.ts"),
  "node:fs": at("fs.ts"),
  "node:path": at("path.ts"),
  "node:net": at("net.ts"),
  "node:os": at("node.ts"),
  "node:url": at("node.ts"),
  "node:child_process": at("node.ts"),
  "node:module": at("node.ts"),
  "node:dgram": at("node.ts"),
  "node:http": at("node.ts"),
  "node:events": require.resolve("events/"),
  "node-datachannel": at("datachannel.ts"),
  ws: at("ws.ts"),
};

await build({
  entryPoints: { app: join(here, "app", "main.tsx"), bench: join(here, "bench.ts"), worker: join(here, "worker.ts"), selftest: join(here, "selftest.ts") },
  outdir: join(here, "dist"),
  bundle: true,
  format: "esm",
  // The sentence model's runtime is loaded when first wanted, as a file of its own.
  splitting: true,
  chunkNames: "chunks/[name]-[hash]",
  platform: "browser",
  target: "es2022",
  minify: process.env.NODE_ENV !== "development",
  sourcemap: true,
  jsx: "automatic",
  define: { "process.env.NODE_ENV": JSON.stringify(process.env.NODE_ENV === "development" ? "development" : "production") },
  // The interface's fonts (@squonkstack/ui) travel inside the stylesheet.
  loader: { ".yaml": "text", ".md": "text", ".woff2": "dataurl" },
  logLevel: "warning",
  plugins: [
    {
      name: "browser-parts",
      setup(b) {
        b.onResolve({ filter: /^(node:.*|node-datachannel|ws)$/ }, (a) => {
          if (PARTS[a.path]) return { path: PARTS[a.path] };
          return { errors: [{ text: `${a.path} has no stand-in in apps/web/platform (imported by ${a.importer})` }] };
        });
        // The store: src/core/relate.ts loads the native module; here it is the WASM one.
        b.onResolve({ filter: /^\.\/relate\.js$/ }, (a) => (/[\\/]src[\\/]core$/.test(a.resolveDir) ? { path: at("relate.ts") } : undefined));
        // The search embedder: src/core/embed.ts loads a native addon; here the model runs under transformers.js.
        b.onResolve({ filter: /^\.\/embed\.js$/ }, (a) => (/[\\/]src[\\/]core$/.test(a.resolveDir) ? { path: at("embed.ts") } : undefined));
        // The platform's own packages are installed beside it, not beside src/.
        b.onResolve({ filter: /^(buffer|events|@noble\/.*|@relate\/relate-wasm|@huggingface\/transformers|@mlc-ai\/web-llm)$/ }, (a) => (a.pluginData === "here" ? undefined : b.resolve(a.path, { resolveDir: here, kind: a.kind, pluginData: "here" })));
      },
    },
  ],
});
mkdirSync(join(here, "dist"), { recursive: true });
for (const page of ["index.html", "bench.html"]) copyFileSync(join(here, page), join(here, "dist", page));
writeFileSync(join(here, "dist", "selftest.html"), '<!doctype html><meta charset="utf-8"><title>selftest running</title><pre id="out">running…</pre><script type="module" src="./selftest.js"></script>\n');
copyFileSync(require.resolve("@relate/relate-wasm/relate_bg.wasm"), join(here, "dist", "relate_bg.wasm"));
for (const f of ["app.js", "app.css", "worker.js", "relate_bg.wasm"]) console.log(`${f}: ${Math.round(statSync(join(here, "dist", f)).size / 1024)} KB`);
