// A reranker for search results, in the worker beside the embedder: a small
// cross-encoder under transformers.js. The embedder turns the question and
// each claim into a vector apart from one another; this reads the question
// and one result together and says how well the result answers it, which is
// slower and sharper. So it only sees the handful search already found.
//
// The model is the two-layer TinyBERT cross-encoder: on a real context it put
// the right claim first as often as the larger MiniLM one, at a fifth of the
// size and several times the speed (see README.md).
//
// It is optional: without it, search returns vine's own order.
const REPO = "Xenova/ms-marco-TinyBERT-L-2-v2";
/** How many of search's results the reranker reads: the right claim is often in the first twenty, not the first few. */
export const RERANK_DEPTH = 20;

let tokenizer: any;
let model: any;
let loading: Promise<void> | undefined;
export const rerankState = { asked: false, loaded: false, load_ms: 0, calls: 0, error: undefined as string | undefined };

/** Starts loading the reranker (about 5 MB the first time, from the browser's cache after). */
export function loadReranker(onProgress?: (p: { file?: string; progress?: number; loaded?: number; total?: number; status?: string }) => void): Promise<void> {
  rerankState.asked = true;
  loading ??= (async () => {
    const t0 = performance.now();
    try {
      const { AutoModelForSequenceClassification, AutoTokenizer, env } = await import("@huggingface/transformers");
      env.allowLocalModels = false;
      tokenizer = await AutoTokenizer.from_pretrained(REPO, { progress_callback: onProgress as never });
      model = await AutoModelForSequenceClassification.from_pretrained(REPO, { dtype: "q8", device: "wasm", progress_callback: onProgress as never });
      rerankState.loaded = true;
      rerankState.load_ms = Math.round(performance.now() - t0);
    } catch (e) {
      rerankState.error = String((e as Error)?.message ?? e);
      loading = undefined;
      throw e;
    }
  })();
  return loading;
}

/** A score for each text against the query: higher answers it better. Undefined if the reranker can't be had. */
export async function rerank(query: string, texts: string[]): Promise<number[] | undefined> {
  if (!texts.length) return [];
  try {
    await loadReranker();
    const inputs = tokenizer(new Array(texts.length).fill(query), { text_pair: texts, padding: true, truncation: true, max_length: 256 });
    const { logits } = await model(inputs);
    rerankState.calls++;
    return Array.from(logits.data as Float32Array);
  } catch {
    return undefined;
  }
}
