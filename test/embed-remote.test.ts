import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { chooseEmbedder, embedOne, EmbedderUnavailable, HashEmbedder } from "../src/core/embed.js";
import { readProfiles, removeProfile, resolveSettings, saveProfile, useProfile } from "../src/core/embed-config.js";
import { forgetLearntLengths, MAX_DIM, RemoteEmbedder } from "../src/core/embed-remote.js";
import { Graph } from "../src/core/graph.js";
import { act, alice, reader, tempDir } from "./helpers.js";

type Row = Record<string, any>;

// Vector lengths are learnt once per process and model name, so each test that
// needs a probe request uses a model name of its own.
//
// A fake OpenAI-style embeddings service. Its vectors sort texts into topics by
// keyword (like test/embed.test.ts's TopicEmbedder), scaled by 3 so the client
// must make them unit length, and padded to `dim`.
interface Seen {
  auth?: string;
  headers: IncomingMessage["headers"];
  body: { model: string; input: string[]; dimensions?: number; encoding_format?: string };
}
const fake = {
  dim: 8,
  mode: "ok" as "ok" | "down" | "busy-once" | "refuse" | "too-long" | "short",
  seen: [] as Seen[],
};
let server: Server;
let base: string;

function topic(text: string, dim: number): number[] {
  const v = new Array<number>(dim).fill(0);
  const t = text.replace(/^(search_query|search_document): /, "");
  if (/ship|release/i.test(t)) v[0] = 3;
  else if (/database|postgres/i.test(t)) v[1] = 3;
  else v[2] = 3;
  return v;
}

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = JSON.parse(raw);
      fake.seen.push({ auth: req.headers.authorization, headers: req.headers, body });
      const send = (status: number, json: unknown, headers: Record<string, string> = {}) => {
        res.writeHead(status, { "content-type": "application/json", ...headers });
        res.end(JSON.stringify(json));
      };
      if (req.url !== "/v1/embeddings") return send(404, { error: { message: "no such path" } });
      if (fake.mode === "down") return send(503, { error: { message: "overloaded" } });
      if (fake.mode === "refuse") return send(401, { error: { message: `Incorrect API key provided: ${req.headers.authorization?.slice(7)}` } });
      if (fake.mode === "busy-once") {
        fake.mode = "ok";
        return send(429, { error: { message: "slow down" } }, { "retry-after": "0.01" });
      }
      const dim = fake.mode === "too-long" ? MAX_DIM + 1 : fake.mode === "short" ? 3 : (body.dimensions ?? fake.dim);
      // Answered out of order, as the API allows: the client sorts by index.
      const data = body.input.map((t: string, index: number) => ({ object: "embedding", index, embedding: topic(t, dim) })).reverse();
      send(200, { object: "list", data, model: body.model });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));
beforeEach(() => {
  fake.mode = "ok";
  fake.dim = 8;
  fake.seen = [];
});

const remote = (extra: Partial<ConstructorParameters<typeof RemoteEmbedder>[0]> = {}) =>
  new RemoteEmbedder({ baseUrl: base, model: "fake-embed", apiKey: "sk-test-secret-1234", retries: 1, pauseMs: 200, ...extra });

describe("the remote embedder", () => {
  it("learns its vector length, batches, keeps order and returns unit vectors", async () => {
    const e = remote({ batch: 2 });
    await e.prepare();
    expect(e.dim).toBe(8);
    expect(e.remote).toBe(`127.0.0.1:${new URL(base).port}`);
    expect(e.name).toBe(`openai:${e.remote}/v1/fake-embed`);
    fake.seen = [];
    const v = await e.embed(["The release ships Friday", "…", "Postgres for billing", "Office hours", "Release notes"], "document");
    expect(fake.seen.map((s) => s.body.input.length)).toEqual([2, 2]); // the empty text isn't sent
    expect(v[1]).toBeNull();
    expect(v[0]![0]).toBeCloseTo(1);
    expect(v[2]![1]).toBeCloseTo(1);
    expect(v[3]![2]).toBeCloseTo(1);
    expect(v[4]![0]).toBeCloseTo(1);
    expect(fake.seen[0]!.auth).toBe("Bearer sk-test-secret-1234");
    expect(fake.seen[0]!.body).toMatchObject({ model: "fake-embed", encoding_format: "float" });
  });

  it("asks for a vector length, and puts each purpose's prefix before the text", async () => {
    const e = remote({ dimensions: 16, queryPrefix: "search_query: ", documentPrefix: "search_document: " });
    expect(e.dim).toBe(16); // known without a request
    expect(e.name).toMatch(/fake-embed@16\+p[0-9a-f]{8}$/);
    await embedOne(e, "release", "query");
    await embedOne(e, "release", "document");
    expect(fake.seen.map((s) => [s.body.dimensions, s.body.input[0]])).toEqual([
      [16, "search_query: release"],
      [16, "search_document: release"],
    ]);
  });

  it("sends the key in the header and form asked for, with extra headers", async () => {
    const e = remote({ model: "hdr-1", authHeader: "api-key", headers: { "x-gateway": "on" } });
    await e.prepare();
    expect(fake.seen[0]!.headers["api-key"]).toBe("sk-test-secret-1234");
    expect(fake.seen[0]!.auth).toBeUndefined();
    expect(fake.seen[0]!.headers["x-gateway"]).toBe("on");
  });

  it("waits and retries when the service is busy", async () => {
    const e = remote({ model: "busy-1" });
    fake.mode = "busy-once";
    await e.prepare();
    expect(e.dim).toBe(8);
    expect(fake.seen.length).toBe(2);
  });

  it("gives up after its retries, then doesn't try again for a while", async () => {
    const e = remote({ dimensions: 8 });
    fake.mode = "down";
    await expect(e.embed(["release"], "document")).rejects.toThrow(EmbedderUnavailable);
    expect(fake.seen.length).toBe(2); // one try and one retry
    fake.mode = "ok";
    await expect(e.embed(["release"], "document")).rejects.toThrow(/failed a moment ago/);
    expect(fake.seen.length).toBe(2);
    await new Promise((r) => setTimeout(r, 250));
    expect((await e.embed(["release"], "document"))[0]).toHaveLength(8);
  });

  it("doesn't retry a refusal, and keeps the key out of the message", async () => {
    const e = remote({ dimensions: 8 });
    fake.mode = "refuse";
    const err = (await e.embed(["release"], "document").catch((x: unknown) => x)) as Error;
    expect(err).toBeInstanceOf(EmbedderUnavailable);
    expect(err.message).toMatch(/refused the request \(HTTP 401: Incorrect API key provided: \*\*\*\)/);
    expect(err.message).not.toContain("sk-test-secret-1234");
    expect(fake.seen.length).toBe(1);
  });

  it("refuses vectors longer than Relate can index, and vectors of the wrong length", async () => {
    fake.mode = "too-long";
    await expect(remote({ model: "long-1" }).prepare()).rejects.toThrow(/more than the 4096 Relate can index/);
    const e = remote({ dimensions: 8 });
    fake.mode = "short";
    await expect(e.embed(["release"], "document")).rejects.toThrow(/returned 3 numbers, not 8/);
    expect(() => remote({ dimensions: MAX_DIM + 1 })).toThrow(/from 1 to 4096/);
  });

  it("remembers a learnt length in a file, for a context that opens while the service is away", async () => {
    const lengthsFile = join(tempDir(), "lengths.json");
    await remote({ model: "kept-1", lengthsFile }).prepare();
    fake.mode = "down";
    forgetLearntLengths(); // a new process
    const again = remote({ model: "kept-1", lengthsFile });
    await again.prepare();
    expect(again.dim).toBe(8);
    expect(JSON.parse(readFileSync(lengthsFile, "utf8"))).toEqual({ [again.name]: 8 });
  });

  it("can't learn its length while the service is away, unless the store recorded it", async () => {
    fake.mode = "down";
    const e = remote({ model: "away-1" });
    await expect(e.prepare()).rejects.toThrow(/VINE_EMBEDDER_DIMENSIONS/);
    const e2 = remote({ model: "away-2" });
    await e2.prepare({ name: e2.name, dim: 12 });
    expect(e2.dim).toBe(12);
  });
});

describe("choosing a remote embedder", () => {
  const env = (vars: Record<string, string>) => ({ ...vars }) as NodeJS.ProcessEnv;

  it("takes everything from environment variables", () => {
    const dataDir = tempDir();
    const r = resolveSettings("openai", {
      dataDir,
      env: env({ VINE_EMBEDDER_MODEL: "m1", VINE_EMBEDDER_BASE_URL: base, VINE_EMBEDDER_DIMENSIONS: "256", VINE_EMBEDDER_API_KEY: "k", VINE_EMBEDDER_HEADERS: '{"x-a":"b"}' }),
    })!;
    expect(r.settings).toMatchObject({ model: "m1", baseUrl: base, dimensions: 256, apiKey: "k", headers: { "x-a": "b" } });
    expect(r.sources).toMatchObject({ model: "env VINE_EMBEDDER_MODEL", apiKey: "env VINE_EMBEDDER_API_KEY", dimensions: "env VINE_EMBEDDER_DIMENSIONS" });
    expect(() => resolveSettings("openai", { dataDir, env: env({ VINE_EMBEDDER_HEADERS: "[1]" }) })).toThrow(/JSON object/);
  });

  it("reads the provider's own variables, and fills in defaults", () => {
    const dataDir = tempDir();
    const o = resolveSettings("openai", { dataDir, env: env({ OPENAI_API_KEY: "sk-o" }) })!;
    expect(o.settings).toMatchObject({ baseUrl: "https://api.openai.com/v1", model: "text-embedding-3-small", apiKey: "sk-o" });
    expect(o.sources.apiKey).toBe("env OPENAI_API_KEY");
    const l = resolveSettings("ollama", { dataDir, env: env({ OLLAMA_HOST: "bigboy", OPENAI_API_KEY: "sk-o" }) })!;
    expect(l.settings).toMatchObject({ baseUrl: "http://bigboy:11434/v1", model: "nomic-embed-text", queryPrefix: "search_query: ", documentPrefix: "search_document: " });
    expect(l.settings.apiKey).toBeUndefined(); // OpenAI's key isn't sent to Ollama
    expect(resolveSettings("ollama", { dataDir, env: env({ OLLAMA_HOST: "https://ollama.example.com" }) })!.settings.baseUrl).toBe("https://ollama.example.com/v1");
  });

  it("never turns a service on just because its key is set", () => {
    const dataDir = tempDir();
    const c = chooseEmbedder("", { dataDir, env: env({ OPENAI_API_KEY: "sk-o" }) });
    expect(c.embedder.remote).toBeUndefined();
  });

  it("saves profiles without their keys, and env settings override them", () => {
    const dataDir = tempDir();
    saveProfile(dataDir, "work", { provider: "openai", model: "m-profile", baseUrl: base, key: { store: "file" } }, "sk-file-key-9999");
    const saved = readFileSync(join(dataDir, "embedders.json"), "utf8");
    expect(saved).toContain("m-profile");
    expect(saved).not.toContain("sk-file-key-9999");
    const r = resolveSettings("work", { dataDir, env: env({}) })!;
    expect(r.settings).toMatchObject({ model: "m-profile", apiKey: "sk-file-key-9999" });
    expect(r.sources).toMatchObject({ model: "profile work", apiKey: "file" });
    const over = resolveSettings("work", { dataDir, env: env({ VINE_EMBEDDER_MODEL: "m-env", VINE_EMBEDDER_API_KEY: "sk-env" }) })!;
    expect(over.settings).toMatchObject({ model: "m-env", apiKey: "sk-env" });
    expect(() => saveProfile(dataDir, "openai", { provider: "openai" })).toThrow(/name of a provider/);
    expect(() => saveProfile(dataDir, "Bad Name", { provider: "openai" })).toThrow(/lower-case/);
  });

  it("uses the active profile when VINE_EMBEDDER isn't set, and VINE_EMBEDDER beats it", () => {
    const dataDir = tempDir();
    saveProfile(dataDir, "home", { provider: "ollama", baseUrl: "http://bigboy:11434" });
    expect(chooseEmbedder("", { dataDir, env: env({}) }).embedder.remote).toBeUndefined();
    useProfile(dataDir, "home");
    const c = chooseEmbedder("", { dataDir, env: env({}) });
    expect(c.embedder.remote).toBe("bigboy:11434");
    expect(c.sources?.provider).toBe("profile home");
    expect(chooseEmbedder("hash", { dataDir, env: env({}) }).embedder).toBeInstanceOf(HashEmbedder);
    useProfile(dataDir, "hash");
    expect(chooseEmbedder("", { dataDir, env: env({}) }).embedder).toBeInstanceOf(HashEmbedder);
    expect(() => useProfile(dataDir, "nobody")).toThrow(/no embedder profile 'nobody'/);
    useProfile(dataDir, "home");
    expect(removeProfile(dataDir, "home")).toBe(true);
    expect(readProfiles(dataDir).active).toBeUndefined();
  });

  it("says so when a profile's key isn't where it should be", () => {
    const dataDir = tempDir();
    saveProfile(dataDir, "envkey", { provider: "openai", key: { store: "env", env: "MY_EMBED_KEY" } });
    expect(() => resolveSettings("envkey", { dataDir, env: env({}) })).toThrow(/MY_EMBED_KEY, which isn't set/);
    expect(resolveSettings("envkey", { dataDir, env: env({ MY_EMBED_KEY: "x" }) })!.settings.apiKey).toBe("x");
  });
});

describe("a graph with a remote embedder", () => {
  const vectors = (g: Graph) =>
    (g as any).conn.query("MATCH (n:Claim|Question) RETURN n.text AS text, n.embedding IS NULL AS missing ORDER BY text").rows as Row[];

  it("searches by meaning, saves without a vector while the service is away, and fills it in after", async () => {
    const dataDir = tempDir();
    const logs: string[] = [];
    const g = await Graph.open({ dataDir, name: "remote", embedder: remote({ model: "graph-1" }), log: (m) => logs.push(m) });
    const release = (await act(g, "add_claim", { text: "The release is scheduled for the first week of December." }, alice)) as Row;
    await act(g, "add_claim", { text: "We chose Postgres over MongoDB for the billing service." }, alice);
    // No word in common with the claim: only the service's vectors can find it.
    expect(((await act(g, "search", { query: "ship" }, reader)) as Row[])[0]).toMatchObject({ id: release.id });

    fake.mode = "down";
    const later = (await act(g, "add_claim", { text: "The database moves to new disks on Tuesday." }, alice)) as Row;
    expect(vectors(g).find((r) => r.text.startsWith("The database"))!.missing).toBe(true);
    expect(g.missingVectors()).toBe(1);
    expect(logs.join("\n")).toMatch(/Saved without a search vector/);
    // The search can't be embedded either: it still answers from the words.
    expect(((await act(g, "search", { query: "disks Tuesday" }, reader)) as Row[]).map((r) => r.id)).toContain(later.id);

    fake.mode = "ok";
    await new Promise((r) => setTimeout(r, 250)); // the pause after a failure
    expect(await g.backfill()).toBe(1);
    expect(g.missingVectors()).toBe(0);
    expect(((await act(g, "search", { query: "postgres" }, reader)) as Row[]).length).toBeGreaterThan(0);
  });

  it("opens while the service is away, using the length the store recorded", async () => {
    const dataDir = tempDir();
    const g1 = await Graph.open({ dataDir, name: "offline", embedder: remote({ model: "graph-2" }) });
    await act(g1, "add_claim", { text: "The release is scheduled for the first week of December." }, alice);
    fake.mode = "down";
    const g2 = await Graph.open({ dataDir, name: "offline", embedder: remote({ model: "graph-2" }) });
    expect((await g2.info()).embedder).toBe(g1.embedder.name);
    const r = (await act(g2, "add_claim", { text: "Office hours change in January." }, alice)) as Row;
    expect(r.id).toMatch(/^c_/);
  });

  it("makes every vector again when the model changes, leaving gaps to fill if the service fails", async () => {
    const dataDir = tempDir();
    const g1 = await Graph.open({ dataDir, name: "switch" });
    await act(g1, "add_claim", { text: "The release is scheduled for the first week of December." }, alice);
    await act(g1, "add_claim", { text: "We chose Postgres over MongoDB for the billing service." }, alice);
    const g2 = await Graph.open({ dataDir, name: "switch", embedder: remote({ model: "graph-3" }) });
    expect((await g2.info()).embedder).toBe(g2.embedder.name);
    expect(vectors(g2).every((r) => !r.missing)).toBe(true);
    expect(((await act(g2, "search", { query: "ship" }, reader)) as Row[]).length).toBeGreaterThan(0);

    // Another model, and the service goes away after telling its length.
    const e = remote({ model: "graph-4" });
    await e.prepare();
    fake.mode = "down";
    const g3 = await Graph.open({ dataDir, name: "switch", embedder: e });
    expect((await g3.info()).embedder).toBe(e.name);
    expect(vectors(g3).every((r) => r.missing)).toBe(true);
    expect(((await act(g3, "search", { query: "Postgres" }, reader)) as Row[]).length).toBe(1);
  });
});
