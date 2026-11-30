# Vine Context in a browser tab

Work in progress. This folder builds vine for a browser with nothing under
`src/` changed: the bundler points each Node part that vine imports at a
stand-in in `platform/`. The page so far is a test bench (create or join a
context, add and search claims, make a join code), not the designed app.

## How it fits together

- **A worker is a whole vine machine** (`worker.ts`). It runs the same `Host`
  as `vine` in a terminal, with:
  - `platform/fs.ts` + `persist.ts`: vine's small files (change log, identity,
    group, invites) in memory, saved to one OPFS file.
  - `platform/relate.ts`: the WASM build of Relate behind the native module's
    shape. It has no transactions and no hybrid search, so rollback puts back
    property writes by hand and the two searches are fused in JS.
  - `platform/net.ts`: the host's local socket as an in-memory pair.
  - `platform/crypto.ts`: `node:crypto` over the `@noble` libraries.
  - `platform/ws.ts`: the `ws` package over the browser's WebSocket.
- **The page holds the WebRTC connections.** A browser offers WebRTC on a
  page only, and Relate's OPFS store in a worker only. So
  `platform/datachannel.ts` (worker) is a stand-in that tells
  `platform/rtc-page.ts` + `rtc-direct.ts` (page) what to do.
- One tab per profile: the OPFS file is held exclusively, and a second tab is
  told so. `#p=name` gives a tab another profile.

## Test results, 1 Dec 2026

Against a terminal host (`test-host.ts`: vine's `Host`, node-datachannel, the
public relays), on one Mac.

| What | Result |
|---|---|
| vine's whole host and graph in a browser | Works. 20 tool calls (every read tool, `what_if`, fused search) answered correctly in 346 ms |
| Reload | The context reopens from OPFS with its claims; no rebuild |
| Join a terminal host | 2.8 to 3.7 s |
| Mesh after joining | Links; a claim written in the tab reaches the terminal and the reverse, with the digest of what changed |
| Closed, then reopened | Relinked and caught up with a claim written meanwhile in 10.9 s |
| TURN only (both ends `relay`) | Joined in 2.8 s, linked in 4.9 s, route reported "relayed", claim synced. TURN was `node-turn` on the same LAN, not coturn behind a real NAT |
| Sentence model under transformers.js | Loads in 5.2 s the first time, 29 ms a text. Cosine with the native embedder's vectors: 0.9988 to 1.0 |
| Safari 26.1 | `selftest.html` passed 4 runs of 5. The first run failed writing to the second store: `storage error: uncertain WAL outcome … close and reopen` |
| Chromium 156 (Claude's pane) | `selftest.html` passed |
| Model tests on the WASM store, in Node | 33 of 34 (`vitest.wasm.config.ts`) |

## Known problems

- **Safari storage error, once in five runs.** Relate's WASM build reported an
  uncertain write-ahead-log outcome on Safari's first visit. The store has to
  be closed, reopened and rebuilt from the change log when that happens;
  nothing does that yet.
- **`thread` returns replies in no fixed order** on the WASM build (newest
  first, here). `tools.yaml` relies on the native build's order.
- **Applying a change is not atomic** (no transactions): a failure part-way
  needs a rebuild from the log.
- **The sentence model is not wired in.** vine's `embed()` is synchronous and
  transformers.js is async, so vectors have to be made before a tool call and
  filled in later for changes from peers. The browser uses the built-in
  word-matching embedder.
- A link's route is read once when it forms; in a browser it is known a moment
  later, so `info` can show none until the next read.
- Not tested: a strict NAT, Firefox, a returning visit in Safari, two browser
  tabs in one context with no terminal host, more than a few hundred changes.
- `apps/web` is not type-checked by `npm run typecheck` yet, and its
  dependencies are in its own `package.json`, not the root one.

## Run it

```bash
cd apps/web && npm install && cd ../..
node apps/web/build.mjs                                   # dist/
node apps/web/serve.mjs                                   # http://localhost:4173
npx vitest run --config apps/web/vitest.config.ts         # crypto, both ways
npx vitest run --config apps/web/vitest.wasm.config.ts    # the model on the WASM store
```

The self-running test (any browser; it reports to the test folder):

```bash
npx tsx apps/web/test-host.ts /tmp/vine-web-test          # a terminal host; writes join codes there
node apps/web/serve.mjs --test-dir /tmp/vine-web-test
open -a Safari http://localhost:4173/selftest.html        # then read /tmp/vine-web-test/report-safari.json
```

`embed-test.ts` (the sentence model against the native embedder) needs
`npm install @huggingface/transformers` in this folder, which is about 500 MB.
