// Serves the built page on http://localhost:4173 (OPFS and WebRTC need an http origin).
//   node apps/web/serve.mjs [--test-dir <folder>] [--base <path>]
// With --test-dir, it also serves selftest.ts what it needs from a terminal host's
// folder (test-host.ts): GET /test/code and /test/state, POST /test/say (a claim for
// the host to add) and POST /test/report (written to <folder>/report-<browser>.json).
// For chattest.ts: POST /test/save?name=<name> writes <folder>/<name>.json, and POST
// /test/openai passes a chat completion on to api.openai.com with OPENAI_API_KEY from
// this server's environment, so the page never holds the key.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

// VINE_WEB_DIST names another build folder beside this file (see build.mjs); PORT another port.
const dist = join(dirname(fileURLToPath(import.meta.url)), (process.env.VINE_WEB_DIST ?? "dist").replace(/[^A-Za-z0-9._-]/g, "") || "dist");
const t = process.argv.indexOf("--test-dir");
const testDir = t > 0 ? process.argv[t + 1] : undefined;
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".map": "application/json", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json" };
// --base /some/path serves the folder from under that path only, as a host that publishes it to a sub-path does (GitHub Pages).
const bAt = process.argv.indexOf("--base");
const base = bAt > 0 ? process.argv[bAt + 1].replace(/^\/+|\/+$/g, "") + "/" : "";
let handedOut = 0;
const body = (req) => new Promise((resolve) => { let s = ""; req.on("data", (c) => (s += c)); req.on("end", () => resolve(s)); });

createServer(async (req, res) => {
  const asked = normalize(new URL(req.url, "http://x").pathname).replace(/^\/+/, "");
  if (base && !`${asked}/`.startsWith(base)) return void res.writeHead(404).end("not found");
  const path = asked.slice(base.length).replace(/^\/+/, "") || "index.html";
  try {
    if (path.startsWith("test/")) {
      if (!testDir) return void res.writeHead(404).end();
      const what = path.slice(5);
      if (req.method === "GET" && (what === "code" || what === "state")) {
        res.writeHead(200, { "content-type": what === "state" ? "application/json" : "text/plain", "cache-control": "no-store" });
        // A code lets one machine in: each browser that asks gets the next one.
        if (what === "code") return void res.end(readFileSync(join(testDir, "codes.txt"), "utf8").split("\n").filter(Boolean)[handedOut++] ?? "");
        return void res.end(readFileSync(join(testDir, "state.json")));
      }
      if (req.method === "POST" && what === "save") {
        const name = (new URL(req.url, "http://x").searchParams.get("name") ?? "").replace(/[^A-Za-z0-9._-]/g, "_");
        if (!name || name.startsWith(".")) return void res.writeHead(400).end();
        writeFileSync(join(testDir, `${name}.json`), await body(req));
        return void res.writeHead(204).end();
      }
      // A stand-in for a model server that can't take tools, for checking the chat's fallback to its
      // one-decision-at-a-time loop: it refuses a request with tools, and passes the rest on.
      if (req.method === "POST" && what === "openai-notools/chat/completions") {
        if (!process.env.OPENAI_API_KEY) return void res.writeHead(503).end();
        const b = JSON.parse(await body(req));
        if (b.tools) return void res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "tools are not supported by this test route" } }));
        // The hosted models take only their default temperature and name the limit differently.
        delete b.temperature;
        if (b.max_tokens) (delete b.max_tokens, (b.max_completion_tokens = 2000));
        const r = await fetch("https://api.openai.com/v1/chat/completions", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${process.env.OPENAI_API_KEY}` }, body: JSON.stringify(b) });
        res.writeHead(r.status, { "content-type": "application/json", "cache-control": "no-store" });
        return void res.end(await r.text());
      }
      if (req.method === "POST" && (what === "openai" || what === "openai/chat/completions")) {
        if (!process.env.OPENAI_API_KEY) return void res.writeHead(503, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "This server was started without OPENAI_API_KEY." } }));
        const r = await fetch("https://api.openai.com/v1/chat/completions", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${process.env.OPENAI_API_KEY}` }, body: await body(req) });
        res.writeHead(r.status, { "content-type": "application/json", "cache-control": "no-store" });
        return void res.end(await r.text());
      }
      if (req.method === "POST" && what === "say") appendFileSync(join(testDir, "say.txt"), (await body(req)).replace(/\n/g, " ") + "\n");
      else if (req.method === "POST" && what === "report") {
        const text = await body(req);
        const ua = JSON.parse(text).browser ?? "";
        const name = /Version\/[\d.]+ .*Safari/.test(ua) ? "safari" : /Firefox/.test(ua) ? "firefox" : "chromium";
        // The first visit's report is kept until the returning visit's replaces it with both.
        writeFileSync(join(testDir, `report-${name}.json`), text);
        if (JSON.parse(text).finished) appendFileSync(join(testDir, "runs.jsonl"), JSON.stringify({ browser: name, visit: JSON.parse(text).visit, passed: JSON.parse(text).passed, at: JSON.parse(text).finished }) + "\n");
      } else return void res.writeHead(404).end();
      return void res.writeHead(204).end();
    }
    const file = readFileSync(join(dist, path));
    res.writeHead(200, { "content-type": TYPES[extname(path)] ?? "application/octet-stream", "cache-control": "no-store" });
    res.end(file);
  } catch {
    // Something that fails after its reply has started (a client that went away) has no second answer to give.
    if (res.headersSent) res.end();
    else res.writeHead(404).end("not found");
  }
}).listen(Number(process.env.PORT ?? 4173), "127.0.0.1", () => console.log(`vine web on http://localhost:${process.env.PORT ?? 4173}${testDir ? ` (test folder ${testDir})` : ""}`));
