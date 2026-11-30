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
    property writes by hand and the two searches are fused in JS. A store
    that breaks is rebuilt from the change log.
  - `platform/embed.ts`: the sentence model under transformers.js. vine asks
    for a vector synchronously, so the worker makes it before a call and
    fills in vectors for claims that arrive from other members.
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
public relays), on one Mac. `selftest.html` runs by itself in any browser, as
a first visit and then, after reloading itself, as a returning one.

| What | Result |
|---|---|
| vine's whole host and graph in a browser | Works. 20 tool calls (every read tool, `what_if`, fused search) answered correctly in 346 ms |
| Reload | The context reopens from OPFS with its claims and vectors; no rebuild. 0.8 s with 303 claims |
| Join a terminal host | 2.8 to 3.8 s |
| Mesh after joining | Links; a claim written in the tab reaches the terminal and the reverse, with the digest of what changed |
| Closed, then reopened | Relinked and caught up with a claim written meanwhile in 10.9 s |
| TURN only (both ends `relay`) | Joined in 2.8 s, linked in 4.9 s, route "relayed", claim synced |
| Browser to browser, no terminal | Works through TURN: one tab made the context and answered the join codes, two more joined, all three linked to each other. Not testable direct in Claude's pane (below) |
| 300 claims | Written, shared and given vectors; a new member's welcome carried 306 changes. Search 37 ms, add 28 ms, `beliefs` (200) 180 ms, `basis` 98 ms, `what_if` 19 ms |
| A forced storage failure | The store is emptied and rebuilt from the change log in 0.1 to 0.3 s, and the write that hit it goes through |
| Search by meaning | The sentence model (transformers.js) loads in 1.3 to 5.2 s; a question with no word in common finds its claim, including claims that came from the host |
| Sentence model against the native embedder | Cosine 0.9988 to 1.0 for the same texts; 29 ms a text |
| Safari 26.1 | `selftest.html` passed first and returning visits in every run after recovery was added (four runs). Before, 4 runs of 5: one hit `storage error: uncertain WAL outcome … close and reopen` |
| Chromium 156 (Claude's pane) | `selftest.html` passed, first and returning visit |
| Model tests on the WASM store, in Node | 35 of 35 (`vitest.wasm.config.ts`) |

## What testing found, and what was done

- **Safari's storage error.** A broken store is now emptied and rebuilt from
  the change log, and the failed call is made once more (`worker.ts`,
  `recover`). The real error has not come back to prove it; the test forces
  one with the same message.
- **A change that fails part-way** (there are no transactions) marks the
  store broken, with the same rebuild. At most three rebuilds a session.
- **Saved files** go to two OPFS slots in turn. A slot the browser could not
  size once stopped vine starting; the newest slot that reads whole is used.
- **`thread`** sorted its replies by luck on the native build. It sorts them
  in the query now.
- **`review` took 17 s at 300 claims** on the native build and over a minute
  on WASM. Its "shaky" list now finds the contradicted claims once, first:
  0.2 s native, 0.8 s WASM.
- **WebRTC is not in workers.** See "How it fits together".
- **A background tab's page timers are slowed by the browser.** Tests driven
  from a background tab looked hung; vine itself (in the worker) kept time.

## Known problems

- **Two tabs can't link directly in Claude's pane.** It hides local addresses
  and nothing resolves them, so even a bare WebRTC loopback on one page fails
  there. Through TURN it works; direct browser-to-browser links on a real
  network are untested.
- **The TURN setting is a `localStorage` entry** (`vine-ice`), with no form.
- **The sentence model and its runtime are fetched from huggingface.co and
  jsdelivr** on first use (about 34 MB), then cached by the browser.
- **The page is a test bench**, not the designed app: no explorer, no
  conflicts view, no chat.
- Not tested: a strict NAT, Firefox (not installed here), more than a few
  hundred changes, several contexts open at once beyond two.
- `apps/web` has its own `package.json` and is type-checked on its own
  (`npx tsc -p apps/web`), not by `npm run typecheck`.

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

`embed-test.ts` compares the sentence model with vectors from the native
embedder (it needs an `embed-ref.json` made with `ModelEmbedder`).
`npm install` here takes about 500 MB, most of it transformers.js's Node parts.
