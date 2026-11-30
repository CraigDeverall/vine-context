// Text embedders for the model's vector index.
//
// Every machine embeds its own copy of a graph from the text, so vectors never
// travel between peers and two members may use different embedders. The graph
// records which one made its vectors; opening it with another rebuilds them.

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { packageRoot } from "./package-root.js";

// Words too common to help a search: pronouns, auxiliaries, determiners,
// conjunctions, common prepositions and the pieces contractions split into
// ("we'll" -> "we", "ll"). Without this, "when do we ship?" matches every text
// that contains "we". Kept to grammar words: nothing that could name a topic.
const STOP_WORDS = new Set(
  (
    "a about after also am an and any are as at be because been before being both but by can could " +
    "d did do does doing each for from had has have having he her hers him his how i if in into is it its " +
    "just ll m me might must my nor not of on or our ours re s shall she should so some such t than that " +
    "the their theirs them then there these they this those through to until us ve was we were what when " +
    "where which while who whom whose why will with would you your yours"
  ).split(" "),
);

/** The lower-case words of a text, without the common ones. Falls back to all words. */
export function contentWords(text: string): string[] {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const kept = words.filter((w) => !STOP_WORDS.has(w));
  return kept.length ? kept : words;
}

export interface Embedder {
  readonly name: string;
  readonly dim: number;
  /** A unit-length vector, or null when the text has nothing to embed. */
  embed(text: string): number[] | null;
}

/**
 * Hashes words and three-letter fragments into a fixed-size vector. Needs no
 * model download and works offline, but matches shared words and fragments,
 * not meaning.
 */
export class HashEmbedder implements Embedder {
  // v2: more stop words (0.2.9). A new name makes graphs embedded by the old
  // word list re-embed on their next open, so stored vectors match the queries.
  readonly name = "hash-256-v2";
  readonly dim = 256;

  embed(text: string): number[] | null {
    const vec = new Array<number>(this.dim).fill(0);
    for (const word of contentWords(text)) {
      this.add(vec, "w:" + word, 1.0);
      const padded = `^${word}$`;
      for (let i = 0; i < padded.length - 2; i++) this.add(vec, "t:" + padded.slice(i, i + 3), 0.3);
    }
    const norm = Math.sqrt(vec.reduce((sum, v) => sum + v * v, 0));
    if (norm === 0) return null;
    return vec.map((v) => v / norm);
  }

  private add(vec: number[], feature: string, weight: number): void {
    const n = createHash("sha256").update(feature).digest().readBigUInt64BE(0);
    const sign = n & 1n ? 1.0 : -1.0;
    const i = Number((n >> 1n) % BigInt(this.dim));
    vec[i] = (vec[i] ?? 0) + sign * weight;
  }
}

interface ModelSpec {
  /** The name recorded in the graph. It changes whenever the vectors would. */
  name: string;
  dim: number;
  dir: string;
  file: string;
  pooling: "cls" | "mean";
}

/** The sentence models the native embedder can run, by the short name used in VINE_EMBEDDER. */
export const MODELS: Record<string, ModelSpec> = {
  "bge-small": { name: "bge-small-en-v1.5-int8", dim: 384, dir: "bge-small-en-v1.5", file: "model_quantized.onnx", pooling: "cls" },
  minilm: { name: "all-MiniLM-L6-v2-int8", dim: 384, dir: "all-MiniLM-L6-v2", file: "model_quantized.onnx", pooling: "mean" },
};

/** Texts longer than this many tokens are cut; claims and questions are far shorter. */
const MAX_TOKENS = 256;

interface NativeModel {
  embed(text: string): Float32Array;
}

/** The npm package that holds the prebuilt addon and model for this machine. */
export function platformPackage(): string {
  return `vine-context-embedder-${process.platform}-${process.arch}`;
}

/**
 * Where the native addon and its models are. In order: VINE_EMBEDDER_DIR, the
 * platform package if it is installed beside vine-context, then the folder
 * `npm run build:embedder` fills in a checkout.
 */
export function embedderDir(): string {
  if (process.env.VINE_EMBEDDER_DIR) return process.env.VINE_EMBEDDER_DIR;
  try {
    return dirname(createRequire(join(packageRoot(), "package.json")).resolve(`${platformPackage()}/package.json`));
  } catch {
    return join(packageRoot(), "native", "embedder", "dist");
  }
}

/**
 * A small sentence model run on the CPU by the Rust addon in native/embedder.
 * It matches meaning, not only shared words. Optional: it needs the addon
 * built for this machine and the model's files beside it.
 */
export class ModelEmbedder implements Embedder {
  readonly name: string;
  readonly dim: number;
  private model?: NativeModel;

  constructor(
    private readonly spec: ModelSpec,
    private readonly dir = embedderDir(),
  ) {
    this.name = spec.name;
    this.dim = spec.dim;
    const missing = [join(dir, "embedder.node"), join(dir, "models", spec.dir, spec.file), join(dir, "models", spec.dir, "tokenizer.json")].filter(
      (f) => !existsSync(f),
    );
    if (missing.length)
      throw new Error(
        `The '${spec.name}' embedder is not installed on this machine (missing ${missing[0]}). ` +
          `Install ${platformPackage()} beside vine-context, or build it with \`npm run build:embedder\` in a vine-context checkout, ` +
          "or unset VINE_EMBEDDER to use the built-in one.",
      );
  }

  embed(text: string): number[] | null {
    if (!contentWords(text).length) return null;
    // Loading takes a few hundred milliseconds, so it waits for the first text.
    this.model ??= this.load();
    return Array.from(this.model.embed(text));
  }

  private load(): NativeModel {
    const addon = createRequire(import.meta.url)(join(this.dir, "embedder.node")) as {
      Model: new (dir: string, file: string, pooling: string, maxTokens: number) => NativeModel;
    };
    return new addon.Model(join(this.dir, "models", this.spec.dir), this.spec.file, this.spec.pooling, MAX_TOKENS);
  }
}

/** The model `auto` picks when its package is installed. */
const DEFAULT_MODEL = "bge-small";

interface EmbedderChoice {
  embedder: Embedder;
  /** Why this one, when it wasn't named outright: the words `vine doctor` shows. */
  why?: string;
}

/**
 * The embedder named by VINE_EMBEDDER: `auto` (the default) takes the sentence
 * model when its package is installed and works here, else the built-in hash;
 * `hash`, or a model's short or recorded name, takes that one and nothing else.
 */
export function chooseEmbedder(name = process.env.VINE_EMBEDDER): EmbedderChoice {
  if (!name || name === "auto") {
    const spec = MODELS[DEFAULT_MODEL]!;
    const dir = embedderDir();
    let model: ModelEmbedder;
    try {
      model = new ModelEmbedder(spec, dir);
    } catch {
      return { embedder: new HashEmbedder(), why: `the ${platformPackage()} package isn't installed, so search matches words, not meaning` };
    }
    // Loads the addon now, so a build that doesn't run on this machine is found here, not on the first write.
    try {
      const v = model.embed("hello graph");
      if (v?.length !== spec.dim) throw new Error(`gave ${v?.length ?? "no"} numbers, not ${spec.dim}`);
    } catch (e) {
      return { embedder: new HashEmbedder(), why: `the ${platformPackage()} package is installed but doesn't run here (${(e as Error).message}), so search matches words, not meaning` };
    }
    return { embedder: model, why: `${spec.name}, installed with vine: search matches meaning` };
  }
  if (name === "hash" || name === "hash-256" || name === "hash-256-v2") return { embedder: new HashEmbedder() };
  const spec = MODELS[name] ?? Object.values(MODELS).find((m) => m.name === name);
  if (spec) return { embedder: new ModelEmbedder(spec) };
  throw new Error(`Unknown embedder '${name}'. Available: auto, hash, ${Object.keys(MODELS).join(", ")}.`);
}

/** The embedder named by VINE_EMBEDDER (see chooseEmbedder). `warn` hears why `auto` fell back to the hash. */
export function makeEmbedder(name = process.env.VINE_EMBEDDER, warn?: (why: string) => void): Embedder {
  const c = chooseEmbedder(name);
  if (c.why && c.embedder instanceof HashEmbedder) warn?.(`search embedder: ${c.why}`);
  return c.embedder;
}
