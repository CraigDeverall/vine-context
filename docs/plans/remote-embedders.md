# Plan: remote embedding providers

Status: PR 1 built on branch `remote-embedders` (1 Dec 2026). "As built" at the end lists where it differs from this plan.
Shared context: question `q_01a22dde` in `neo4j-relateddb-hackathon` (replies `r_01a22de0`, `r_01a22de2`), claims `c_01a22c3f` and `c_01a22de0`.

## Goal

Let a machine's search use a hosted or self-hosted embedding model in place of
the built-in ones, configured by environment variables or saved profiles, with
keys kept out of files. The default stays local (`auto`: bge-small, else hash),
so nothing changes for anyone who doesn't opt in, and judges can still run Vine
offline with no account anywhere.

Why this is safe to add: every machine embeds its own copy of a context from the
text, and vectors are never sent to peers (`src/core/embed.ts` header,
`Graph.open`). One member using OpenAI changes nothing for the others' search
or sync. A graph already records which embedder made its vectors and makes them
again when that changes (`Graph.open`, `reembed`).

## Delivery

| PR | Contents |
|---|---|
| **1 (this plan)** | Async interface with query/document purpose, `openai` (OpenAI-compatible) adapter with an `ollama` preset, env vars, saved profiles, secrets, `vine embedder` commands, `vine doctor`, outage handling and backfill, docs |
| 2 | `azure`: classic deployment URLs + `api-version`; `api-key` header, Entra ID client credentials, or a token from `az` |
| 3 | `cohere` and `gemini` native APIs |
| 4 | `bedrock` and `vertex`, with the AWS and Google SDKs as optional dependencies loaded only when chosen |

Not in PR 1: the per-context override (still undecided; see "Open decisions").

## PR 1 in detail

### 1. Interface

```ts
type Purpose = "document" | "query";
interface Embedder {
  readonly name: string;   // recorded in the graph; changes whenever the vectors would
  readonly dim: number;
  embed(texts: string[], purpose: Purpose): Promise<(number[] | null)[]>;
  readonly remote?: { host: string };   // set when text leaves this machine
}
```

- `HashEmbedder` and `ModelEmbedder` keep their maths and wrap the result.
- `dim` of a remote embedder is learnt by one probe request when it is first used
  (or taken from `dimensions` when set), then fixed for the process.
- Call sites, and the purpose each passes:

| Where | Purpose | Note |
|---|---|---|
| `Graph.params` (search tool's `query_vector`) | query | becomes async; `call` already is |
| `Graph.applyOne` (claim, question) | document | already async |
| `Graph.reembed` | document | becomes async and batched (see 4) |
| `Catalogue.sync` (context cards) | document | already inside `serial` |
| `Catalogue.find` | query | already async |
| `vine doctor` | query | already async |

### 2. The `openai` adapter (`src/core/embed-remote.ts`)

- `POST {baseUrl}/embeddings` with `{ model, input: [...], dimensions? , encoding_format: "float" }`,
  Node's built-in `fetch`, no new dependency.
- Covers OpenAI, Mistral, Together, Fireworks, DeepInfra, Jina, Voyage, Nomic,
  Gemini's OpenAI-style endpoint, Azure's `/openai/v1` API, LiteLLM / Portkey /
  Cloudflare AI Gateway, and self-hosted Ollama, LM Studio, vLLM, LocalAI,
  llama.cpp server, Hugging Face TEI and Infinity.
- Auth header: `Authorization: Bearer <key>` by default; header name and scheme
  can be changed (`api-key`, `x-api-key`, no scheme) for gateways and Azure v1.
- Batches of up to 96 texts per request (configurable), timeout 15 s per request.
- Retries 429 and 5xx up to 3 times with backoff, following `Retry-After`.
- Every vector is checked for length and finite numbers, then scaled to unit
  length (the interface promises unit vectors; some servers don't normalise).
- Optional `queryPrefix` / `documentPrefix` added to the text before sending,
  for models that want them (nomic-embed-text `search_query: `, e5 `query: `,
  bge `Represent this sentence…`). `ollama` with a known model fills these in.
- Refuses a vector longer than 4096 numbers with a clear message: Relate's
  vector index takes 4096 and refuses 8192 (claim `c_01a22de0`). Suggest
  `dimensions` for models that can shorten their output.
- Recorded name: `openai:<host>/<model>` plus `@<dimensions>` when set and
  `+prefix` when prefixes are used, so changing model, size, host or prefixes
  makes the vectors again. The key is never part of the name.
- `ollama` preset: provider `openai`, base URL from `OLLAMA_HOST` (default
  `http://localhost:11434`) + `/v1`, no key.

### 3. Configuration

Order: environment variables, then the active saved profile, then `auto`.

**Vine's own variables**

| Variable | Meaning |
|---|---|
| `VINE_EMBEDDER` | `auto`, `hash`, `bge-small`, `minilm`, `openai`, `ollama`, or a saved profile's name |
| `VINE_EMBEDDER_MODEL` | Model name (or deployment name for Azure v1) |
| `VINE_EMBEDDER_BASE_URL` | API base, for self-hosted servers and gateways |
| `VINE_EMBEDDER_DIMENSIONS` | Ask the model for vectors of this length |
| `VINE_EMBEDDER_API_KEY` | The key |
| `VINE_EMBEDDER_HEADERS` | Extra headers as JSON, for gateways |
| `VINE_EMBEDDER_AUTH_HEADER` | Header the key goes in (default `Authorization`, with `Bearer`) |
| `VINE_EMBEDDER_QUERY_PREFIX`, `VINE_EMBEDDER_DOCUMENT_PREFIX` | Text put before queries / stored text |
| `VINE_EMBEDDER_BATCH` | Texts per request |

Any of these given with `VINE_EMBEDDER` set to a profile name override that
profile's value.

**Providers' usual variables**, read only when that provider is chosen:
`OPENAI_API_KEY`, `OPENAI_BASE_URL` (PR 1); `OLLAMA_HOST` (PR 1);
`AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_API_KEY`, `AZURE_TENANT_ID`,
`AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` (PR 2); `COHERE_API_KEY`,
`GEMINI_API_KEY` (PR 3); the AWS credential chain and
`GOOGLE_APPLICATION_CREDENTIALS` (PR 4).

**Rule: a key never chooses the provider.** Many people have `OPENAI_API_KEY`
set for other tools. Only `VINE_EMBEDDER` (or `vine embedder use`) sends claim
text anywhere.

**Saved profiles**: `<dataDir>/embedders.json`, owner-only permissions:

```json
{ "active": "home-ollama",
  "profiles": {
    "home-ollama": { "provider": "ollama", "model": "nomic-embed-text", "baseUrl": "http://bigboy:11434" },
    "openai": { "provider": "openai", "model": "text-embedding-3-small", "dimensions": 1024,
                "key": { "store": "keychain" } } } }
```

- Secrets use the existing `src/core/secret.ts`: `keychain` (service
  `vine-context-embedder`, account = profile name), `env` (names the variable),
  or `file` (a separate owner-only file, as TURN does). `embedders.json` never
  holds a secret value.
- Desktop apps opened from the Dock often don't see shell variables, so the MCP
  server may not either: profiles cover that case, as do `env` entries in the
  plugin's `.mcp.json`. The docs say so.

### 4. Outages and backfill

- **Writing** (`applyOne`, `Catalogue.sync`): if the provider can't be reached
  after retries, the claim is still saved, with `embedding: null`, and a warning
  is logged. A synced change is never refused because a provider is down.
- **Searching**: if the query can't be embedded, search runs on the full-text
  index alone and the result says so. (To check while building: whether Relate's
  `COMBINE` accepts a null vector, or the search tool needs a full-text-only
  variant.)
- Never falls back to hash vectors in a remote graph: their length differs and
  they would rank nonsense against the stored vectors.
- **Backfill**: nodes with text but no vector get one on `Graph.open`, and in the
  background the next time the provider answers (at most once a minute), in
  batches, inside `serial`.
- **Re-embedding on a change of embedder**: embed everything first in batches,
  outside the transaction, then write. If the provider fails part way, the
  vectors done so far are written, the rest stay null for backfill, and the
  meta records the new embedder. The index is rebuilt for the new length.
- When the provider is down at `Graph.open` and the graph's recorded embedder
  has the same name, its recorded `embedding_dim` is used, so the graph opens.

### 5. CLI and doctor

```
vine embedder                       # same as show
vine embedder show                  # active embedder, where each setting came from, never secret values
vine embedder add NAME --provider openai|ollama [--model M] [--base-url URL]
      [--dimensions N] [--header K=V ...] [--auth-header NAME]
      [--query-prefix S] [--document-prefix S] [--store keychain|env|file] [--key-env VAR]
vine embedder use NAME|auto|hash|bge-small|minilm
vine embedder test [NAME]           # one request: vector length, time, host
vine embedder remove NAME           # also removes its keychain entry
```

- `add` reads the key from a hidden prompt or stdin, never from an argument.
- `vine doctor` gains: provider and host, "claim text is sent to <host>", how
  many nodes have no vector, and the source of each setting (env, profile,
  default).
- The `VINE_EMBEDDER` line in `vine --help` and `docs/GUIDE.md` lists the new
  values; `docs/HOW-IT-WORKS.md` gets a paragraph; `docs/REPLICATION.md`'s note
  on members using different embedders stays true.

### 6. Tests (`test/embed-remote.test.ts`, plus updates to `embed.test.ts`)

A fake OpenAI-style server (`node:http`) on a random local port:

- batches split at the limit; order of vectors kept
- unit-length scaling; wrong length and non-finite numbers refused
- `dimensions` sent; > 4096 refused
- query and document prefixes applied by purpose
- 429 with `Retry-After` retried; timeout and 500 give up after retries
- auth header variants; extra headers sent
- env beats profile; a provider key alone does not switch provider
- outage: claim saved with null vector, search still answers from full text,
  backfill fills it once the server returns
- changing model triggers re-embedding; partial failure leaves nulls, not a
  rolled-back graph
- the key never appears in `embedders.json`, logs, `vine embedder show` or
  `vine doctor`
- existing embedder tests pass unchanged apart from the async signature

### 7. How it's checked

- `npm run check` (typecheck, tests, build) and `npm run versions:check`
  locally, as CI runs them.
- Live: `vine embedder test` against Ollama on bigboy (`nomic-embed-text`), and
  against OpenAI if a key is available, then add and search a claim with each.
- No visual or end-to-end output changes, so this is mode B: local checks, one
  PR through the merge queue.

## Open decisions

1. **Per-context override.** Recommended: a context may say "local only", which
   beats `VINE_EMBEDDER`, so an env var can't send a sensitive context's text to
   the cloud. Not in PR 1.
2. **Save without a vector during an outage.** Recommended yes (above); recorded
   as part of `q_01a22dde`, not yet answered.

## As built (PR 1)

- **Search fallback needed no new tool.** Relate's hybrid search accepts a null
  query vector and then ranks by the full-text index alone (tested 1 Dec 2026),
  so a search during an outage passes null. The search result's shape is
  unchanged: the outage is logged, not added to the result.
- **`vine doctor`** names the remote host and that claim text is sent there. It
  doesn't count texts waiting for a vector (that needs every graph opened);
  `Graph.missingVectors()` exists for a later surface.
- **`vine embedder use`** also takes `auto`, `hash`, `bge-small` and `minilm`,
  saved like a profile choice. `add` takes `--store none` (the default for
  `ollama`) and `--use`.
- **Recorded name** is `openai:<host><path>/<model>`, plus `@<dimensions>` and
  `+p<hash>` when set.
- **Defaults:** 96 texts per request, 10 s timeout, 2 retries, then a 60 s pause
  before trying again, so writes during an outage don't each wait.
- **Version 0.2.9**, with a changelog section; merging the PR releases it.
