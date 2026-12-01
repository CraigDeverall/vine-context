// src/core/embed.ts for a browser: everything it exports, with the sentence
// model run by transformers.js in place of the native addon.
//
// vine asks for a vector synchronously (embed returns at once) and a browser
// can only make one asynchronously. So the model's vectors are made ahead:
// the worker calls `ready(text)` before a tool call that needs one, and
// `embed` hands back what is already made. For text nobody made ready (a
// claim that arrives from another member, or a store being rebuilt) `embed`
// gives no vector, the item is saved without one, and the worker fills it in
// afterwards (worker.ts, backfill). Search finds it by its words until then.
//
// The model, its pooling and its int8 weights are the native embedder's, and
// its vectors match (cosine 0.999 and up), so it records the same name and a
// context's index is the same whichever made it.
import { contentWords, LocalEmbedder, makeEmbedder as realMakeEmbedder, MODELS, type Embedder } from "../../../src/core/embed.js";

export * from "../../../src/core/embed.js";

const SPEC = MODELS["bge-small"]!;
const REPO = "Xenova/bge-small-en-v1.5";
const KEEP = 4000;
const made = new Map<string, number[]>();
let extract: ((text: string, o: { pooling: "cls"; normalize: true }) => Promise<{ data: Float32Array }>) | undefined;
let loading: Promise<void> | undefined;
export const modelState = { asked: false, loaded: false, load_ms: 0, made: 0, missed: 0, error: undefined as string | undefined };

/** Starts loading the model (about 34 MB the first time, from the browser's cache after). */
export function loadModel(onProgress?: (p: { file?: string; progress?: number; loaded?: number; total?: number; status?: string }) => void): Promise<void> {
  modelState.asked = true;
  loading ??= (async () => {
    const t0 = performance.now();
    try {
      const { env, pipeline } = await import("@huggingface/transformers");
      env.allowLocalModels = false;
      extract = (await pipeline("feature-extraction", REPO, { dtype: "q8", device: "wasm", progress_callback: onProgress as never })) as never;
      modelState.loaded = true;
      modelState.load_ms = Math.round(performance.now() - t0);
    } catch (e) {
      modelState.error = String((e as Error)?.message ?? e);
      // So a later try (the person fixes their connection and presses Set up again) starts over.
      loading = undefined;
      throw e;
    }
  })();
  return loading;
}

/** Makes a text's vector, so the next `embed` of it has one. Resolves without one if the model can't be had. */
export async function ready(text: unknown): Promise<number[] | undefined> {
  if (typeof text !== "string" || !contentWords(text).length) return undefined;
  const have = made.get(text);
  if (have) return have;
  try {
    await loadModel();
    const v = Array.from((await extract!(text, { pooling: "cls", normalize: true })).data);
    if (made.size >= KEEP) made.delete(made.keys().next().value!);
    made.set(text, v);
    modelState.made++;
    return v;
  } catch {
    return undefined;
  }
}

// Answers at once, from the vectors `ready` has made: a text it has not seen gets none.
class BrowserModelEmbedder extends LocalEmbedder {
  readonly name = SPEC.name;
  readonly dim = SPEC.dim;
  embedText(text: string): number[] | null {
    if (!contentWords(text).length) return null;
    const v = made.get(text);
    if (!v) modelState.missed++;
    return v ?? null;
  }
}

/** VINE_EMBEDDER=model takes the sentence model; anything else is as in a terminal (the built-in one, in a browser). */
export function makeEmbedder(name = process.env.VINE_EMBEDDER, warn?: (why: string) => void): Embedder {
  if (name === "model" || name === SPEC.name) return new BrowserModelEmbedder();
  return realMakeEmbedder(name === "auto" || !name ? "hash" : name, warn);
}
