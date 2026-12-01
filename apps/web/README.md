# Vine Context in a browser tab

Work in progress. This folder builds vine for a browser with nothing under
`src/` changed: the bundler points each Node part that vine imports at a
stand-in in `platform/`. The page is hosted as static files and everything
else runs on the visitor's computer: their contexts, search, and chat.

## The app

Built with `@squonkstack/ui` and the Vine Context theme, the same as vine's
views in `apps/src` (`app/`):

- **Set up** (`app/Setup.tsx`), on a first visit and from Settings. It says
  what this browser can do (storage, space allowed, WebGPU) before fetching
  anything, then downloads what was chosen with progress: the sentence model
  for search by meaning, the reranker, and a chat model. Each part stands on
  its own: search matches words until the sentence model is in, and every
  action works from the forms with no chat model.
- **Start or join a context**, then four tabs: **Chat**, **Claims** (add,
  search, list), **Questions** (ask, list) and **People** (who is linked, and
  join codes).
- **Chat** (`app/Chat.tsx`, `models/chat.ts`). The model decides what a
  message is (a question for the context, a fact to record, something nobody
  knows, a request to list or to check, or small talk) and the page makes the
  tool call. Each reply says what was done, and a write can be undone while
  vine still holds it (ten seconds).
- **Where the chat model comes from** (`models/provider.ts`): a small model
  in the browser on WebGPU (WebLLM), a server that speaks OpenAI's chat API
  (Ollama, LM Studio, llama.cpp, or a hosted model with a key kept in this
  browser), or none.

`bench.html` is the earlier plain test page; `selftest.html` runs by itself.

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

## The chat model and the reranker, measured

**Chat model** (WebLLM on WebGPU, temperature 0, replies held to a JSON schema;
the tests are in the untracked `spikes/llm` folder). Three sets of 20
messages: one the prompt was first written against, one it had not seen, and
one written before any change was made against the second, run once at the
end. "Right action" is choosing the right tool; "fully right" also needs the
right text and the right link to an existing item.

Both models on the held-out set, with the prompt the app uses (the message
framed as "The person says: …", and the reason asked for before the kind):

| Held-out set, the app's prompt | Download | Right action | Fully right | Links right | Links it shouldn't have made | Seconds a turn |
|---|---|---|---|---|---|---|
| Qwen 3.5, 0.8B | about 0.4 GB | 17 / 20 | 11 / 20 | 2 / 4 | 1 | 4.1 |
| Qwen 3.5, 2B | about 1.0 GB | 18 / 20 | 15 / 20 | 3 / 4 | 0 | 5.1 |

The larger model is the more accurate, mostly in getting the whole turn
right, not only the action. Set up gives both models' figures from this one
table, in the same words, so the choice is download size and speed against
accuracy.

What the prompt changes did, on the same set:

| Held-out set, right action (fully right) | Qwen 3.5, 0.8B | Qwen 3.5, 2B |
|---|---|---|
| Chat loop as first written | 9 (7) | 15 (13) |
| "The person says: " before the message | 10 (8) | not run |
| That, and the reason asked for before the kind (what the app uses) | 17 (11) | 18 (15) |
| Two smaller decisions in place of one | 10 (7) | not run |
| Two decisions, with the reason | 11 (8) | not run |

- As first written, the small model called nearly every message a question
  to look up. Asking it to say what the message does before naming its kind
  is what fixed that; on the unseen set the same change took it from 7 to 15.
- "Fully right" understates it: three of the small model's nine misses are the test's
  stand-in search (word overlap) finding nothing to answer from. The app's
  search is by meaning.
- Its real weak spots: linking a new fact to the item it answers or replaces
  (2 of 4, and one link it shouldn't have made), and "we still don't know…"
  taken as a lookup. Hence Undo, and the note under the chat.
- The prompt changes matter far more to the small model (9 to 17) than to
  the larger one (15 to 18): the larger one mostly got it right already.
- These are 20 messages. A difference of one or two between rows is within
  what another 20 messages could reverse; the gap in "fully right" between
  the two models (11 and 15) is the clearest difference here.
- In the app, in Claude's pane: the 0.4 GB model downloaded in under a
  minute; a question was answered from the context in 6.3 s and a fact
  recorded in 5.6 s.

**Reranker** (`platform/rerank.ts`: `ms-marco-TinyBERT-L-2-v2` under
transformers.js, about 5 MB, reading search's first twenty results). On by
default. Measured in the browser on the current claims of a real context (79
claims, 20 questions written in other words than the claims; 3 of the 20 had
no matching current claim):

| | Right claim first | In the top three | Mean reciprocal rank | Median time a search |
|---|---|---|---|---|
| Search alone | 10 / 20 | 15 / 20 | 0.630 | 38 ms |
| With the reranker | 14 / 20 | 15 / 20 | 0.741 | 192 ms |

- The same questions in Node gave the same counts (10 and 14), for this model
  and for the larger `ms-marco-MiniLM-L-6-v2` (about 23 MB, slower), which is
  why the smaller one is used.
- On 30 short made-up claims and 14 questions the larger model made no clear
  difference (first 11 times against 10, top three 11 against 13). A reranker
  earns its place on longer, real claims.
- It can't find what search didn't return, and the 20 real questions were
  written by the agent that first ran them.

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
- **`scrollIntoView` returns a Promise in current Chromium.** An effect that
  returned it blanked the page (React called it as a cleanup).
- **A page's storage allowance is shared across ports of one host**, and
  follows free disk space: with the spike's models cached under another port,
  the app was allowed 0.2 GB. Set up says so before it downloads.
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
- **No explorer or conflicts view yet**, and one context at a time (the first
  this browser has). At phone width the fourth tab scrolls out of view.
- **A hosted model with a key** works only where the provider speaks
  OpenAI's chat API and allows calls from a browser; an Anthropic-style API
  is not wired in. Chat with a model server was not tested against a real one.
- **Chat on Safari is untested.** The models in the browser need WebGPU.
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
