// An embedder that sends text to an embedding service over HTTP.
//
// It speaks the OpenAI embeddings API (POST {base}/embeddings), which most
// services and self-hosted servers also speak: OpenAI, Mistral, Together,
// Fireworks, DeepInfra, Jina, Voyage, Azure's /openai/v1 API, LiteLLM and other
// gateways, Ollama, LM Studio, vLLM, LocalAI, llama.cpp, Hugging Face TEI and
// Infinity. Which one, and with what key, is chosen in embed-config.ts.
//
// Only this machine's copy of a context is affected: vectors are never sent to
// peers. The service does see every claim's and question's text, which is why
// nothing here is used unless the person chose it.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { contentWords, EmbedderUnavailable, type Embedder, type Purpose } from "./embed.js";

/** Relate's vector index takes vectors up to this long (it refuses 8192). */
export const MAX_DIM = 4096;

export interface RemoteSettings {
  /** The API's base, such as https://api.openai.com/v1. `/embeddings` is added. */
  baseUrl: string;
  model: string;
  /** Ask the model for vectors this long (models that can shorten their output). */
  dimensions?: number;
  apiKey?: string;
  /** The header the key goes in. Default `Authorization`, with `authScheme` `Bearer`. */
  authHeader?: string;
  /** Put before the key in its header. Default `Bearer` for Authorization, nothing otherwise. */
  authScheme?: string;
  /** More headers, for gateways. */
  headers?: Record<string, string>;
  /** Put before a search's text, or before stored text, for models trained with such prefixes. */
  queryPrefix?: string;
  documentPrefix?: string;
  /** Texts per request. */
  batch?: number;
  timeoutMs?: number;
  /** Retries after a 429, a 5xx, a timeout or a network error. */
  retries?: number;
  /** How long to stop trying after the service failed, so writes don't each wait for it. */
  pauseMs?: number;
  /** A file to remember learnt vector lengths in, so a new context can open while the service is away. */
  lengthsFile?: string;
}

function readLengths(file: string | undefined): Record<string, number> {
  if (!file || !existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, "utf8")) as Record<string, number>;
  } catch {
    return {};
  }
}

function rememberLength(file: string | undefined, name: string, dim: number): void {
  if (!file) return;
  try {
    const all = readLengths(file);
    if (all[name] === dim) return;
    all[name] = dim;
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(all, null, 1) + "\n");
    renameSync(tmp, file);
  } catch {
    // Only a convenience: the next probe learns it again.
  }
}

type Fetch = typeof fetch;

// Vector lengths learnt from a service in this process, by embedder name: one probe per process.
const learnt = new Map<string, number>();

/** Forgets the lengths learnt in this process (for tests: as if it had just started). */
export function forgetLearntLengths(): void {
  learnt.clear();
}

export class RemoteEmbedder implements Embedder {
  readonly name: string;
  readonly remote: string;
  private length?: number;
  private downUntil = 0;
  private readonly url: string;

  constructor(
    private readonly s: RemoteSettings,
    private readonly fetchFn: Fetch = fetch,
  ) {
    let base: URL;
    try {
      base = new URL(s.baseUrl);
    } catch {
      throw new Error(`The embedding service's address isn't a URL: '${s.baseUrl}'.`);
    }
    if (base.protocol !== "http:" && base.protocol !== "https:") throw new Error(`The embedding service's address must start with http:// or https://: '${s.baseUrl}'.`);
    if (!s.model) throw new Error("Name the embedding model (VINE_EMBEDDER_MODEL, or --model).");
    if (s.dimensions !== undefined && (!Number.isInteger(s.dimensions) || s.dimensions < 1 || s.dimensions > MAX_DIM))
      throw new Error(`Vector length must be a whole number from 1 to ${MAX_DIM}, not ${s.dimensions}.`);
    const path = base.pathname.replace(/\/+$/, "");
    this.url = `${base.origin}${path}/embeddings`;
    this.remote = base.host;
    const prefixes = s.queryPrefix || s.documentPrefix ? `+p${createHash("sha256").update(`${s.queryPrefix ?? ""}\n${s.documentPrefix ?? ""}`).digest("hex").slice(0, 8)}` : "";
    this.name = `openai:${base.host}${path}/${s.model}${s.dimensions ? `@${s.dimensions}` : ""}${prefixes}`;
    this.length = s.dimensions ?? learnt.get(this.name) ?? readLengths(s.lengthsFile)[this.name];
  }

  get dim(): number {
    if (this.length === undefined) throw new Error(`The embedder ${this.name} doesn't know its vector length yet (prepare() wasn't called).`);
    return this.length;
  }

  /** Learns the vector length with one request, unless it is already known. */
  async prepare(known?: { name: string; dim: number }): Promise<void> {
    if (this.length !== undefined) return;
    try {
      const [v] = await this.request(["hello graph"], "query");
      this.length = v!.length;
      learnt.set(this.name, this.length);
      rememberLength(this.s.lengthsFile, this.name, this.length);
    } catch (e) {
      // The service is away: don't make the first writes wait for it too.
      this.downUntil = Date.now() + (this.s.pauseMs ?? 60_000);
      if (known?.name === this.name && known.dim > 0) {
        this.length = known.dim;
        return;
      }
      throw new Error(
        `Couldn't reach the embedding service at ${this.remote} to learn its vector length (${(e as Error).message}). ` +
          "Set VINE_EMBEDDER_DIMENSIONS (or the profile's --dimensions), or try again when it answers.",
      );
    }
  }

  async embed(texts: string[], purpose: Purpose): Promise<(number[] | null)[]> {
    const out: (number[] | null)[] = texts.map(() => null);
    const todo = texts.map((t, i) => ({ t, i })).filter(({ t }) => contentWords(t).length > 0);
    if (!todo.length) return out;
    if (Date.now() < this.downUntil) throw new EmbedderUnavailable(`the embedding service at ${this.remote} failed a moment ago; trying again shortly`);
    const size = Math.max(1, this.s.batch ?? 96);
    for (let k = 0; k < todo.length; k += size) {
      const part = todo.slice(k, k + size);
      let vectors: number[][];
      try {
        vectors = await this.request(
          part.map(({ t }) => t),
          purpose,
        );
      } catch (e) {
        if (e instanceof EmbedderUnavailable) this.downUntil = Date.now() + (this.s.pauseMs ?? 60_000);
        throw e;
      }
      for (const [j, { i }] of part.entries()) {
        const v = vectors[j]!;
        if (this.length !== undefined && v.length !== this.length)
          throw new EmbedderUnavailable(`the embedding service at ${this.remote} returned ${v.length} numbers, not ${this.length}: was the model changed?`);
        out[i] = v;
      }
    }
    return out;
  }

  /** One request for some texts, retried when the service is busy or briefly away. Vectors come back unit length. */
  private async request(texts: string[], purpose: Purpose): Promise<number[][]> {
    const prefix = (purpose === "query" ? this.s.queryPrefix : this.s.documentPrefix) ?? "";
    const body = JSON.stringify({
      model: this.s.model,
      input: texts.map((t) => prefix + t),
      encoding_format: "float",
      ...(this.s.dimensions ? { dimensions: this.s.dimensions } : {}),
    });
    const headers: Record<string, string> = { "content-type": "application/json", ...this.s.headers };
    if (this.s.apiKey) {
      const header = this.s.authHeader ?? "Authorization";
      const scheme = this.s.authScheme ?? (header.toLowerCase() === "authorization" ? "Bearer" : "");
      headers[header] = scheme ? `${scheme} ${this.s.apiKey}` : this.s.apiKey;
    }
    const retries = this.s.retries ?? 2;
    let last = "";
    for (let attempt = 0; ; attempt++) {
      let wait = 500 * 2 ** attempt;
      try {
        const res = await this.fetchFn(this.url, { method: "POST", headers, body, signal: AbortSignal.timeout(this.s.timeoutMs ?? 10_000) });
        if (res.ok) return this.parse(await res.json(), texts.length);
        const text = await res.text().catch(() => "");
        last = `HTTP ${res.status}${errorMessage(text) ? `: ${errorMessage(text)}` : ""}`;
        if (res.status !== 429 && res.status < 500) throw new EmbedderUnavailable(this.scrub(`the embedding service at ${this.remote} refused the request (${last})`));
        const after = Number(res.headers.get("retry-after"));
        if (Number.isFinite(after) && after > 0) wait = Math.min(after * 1000, 10_000);
      } catch (e) {
        if (e instanceof EmbedderUnavailable) throw e;
        last = (e as Error).name === "TimeoutError" ? "no answer in time" : (e as Error).message;
      }
      if (attempt >= retries) throw new EmbedderUnavailable(this.scrub(`the embedding service at ${this.remote} didn't answer (${last})`));
      await new Promise((r) => setTimeout(r, wait));
    }
  }

  private parse(json: unknown, count: number): number[][] {
    const data = (json as { data?: unknown })?.data;
    if (!Array.isArray(data) || data.length !== count)
      throw new EmbedderUnavailable(`the embedding service at ${this.remote} answered without ${count} embedding${count === 1 ? "" : "s"}`);
    const rows = [...data].sort((a, b) => Number(a?.index ?? 0) - Number(b?.index ?? 0));
    return rows.map((row) => {
      const v = (row as { embedding?: unknown })?.embedding;
      if (!Array.isArray(v) || !v.length || !v.every((x) => typeof x === "number" && Number.isFinite(x)))
        throw new EmbedderUnavailable(`the embedding service at ${this.remote} answered with something that isn't a vector (base64 output isn't supported)`);
      if (v.length > MAX_DIM)
        throw new EmbedderUnavailable(`the model's vectors have ${v.length} numbers, more than the ${MAX_DIM} Relate can index: set a shorter vector length (VINE_EMBEDDER_DIMENSIONS) if the model allows it`);
      const norm = Math.sqrt(v.reduce((sum: number, x: number) => sum + x * x, 0));
      if (norm === 0) throw new EmbedderUnavailable(`the embedding service at ${this.remote} answered with an all-zero vector`);
      return v.map((x: number) => x / norm);
    });
  }

  /** Keeps the key out of messages, should a service quote it back. */
  private scrub(msg: string): string {
    const key = this.s.apiKey;
    return key && key.length >= 4 ? msg.split(key).join("***") : msg;
  }
}

/** The message in an error body, from the shapes services use, cut short. */
function errorMessage(text: string): string {
  let m: unknown = text;
  try {
    const j = JSON.parse(text) as { error?: { message?: unknown } | string; message?: unknown; detail?: unknown };
    m = (typeof j.error === "object" ? j.error?.message : j.error) ?? j.message ?? j.detail ?? text;
  } catch {
    // not JSON: the text itself
  }
  return String(m).replace(/\s+/g, " ").trim().slice(0, 300);
}
