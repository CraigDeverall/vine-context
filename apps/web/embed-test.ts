// Test page: the sentence model vine uses (bge-small, int8) under transformers.js,
// compared with vectors the native embedder made for the same texts (embed-ref.json).
import { env, pipeline } from "@huggingface/transformers";

const out = document.getElementById("out")!;
const cos = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i]!, 0);

async function run() {
  const ref = await (await fetch("./embed-ref.json")).json();
  const result: Record<string, unknown> = { native: ref.name, backend_asked: "wasm" };
  env.allowLocalModels = false;
  const t0 = performance.now();
  const extract = await pipeline("feature-extraction", "Xenova/bge-small-en-v1.5", { dtype: "q8", device: "wasm" });
  result.load_ms = Math.round(performance.now() - t0);
  const t1 = performance.now();
  const vectors: number[][] = [];
  for (const text of ref.texts) vectors.push(Array.from((await extract(text, { pooling: "cls", normalize: true })).data as Float32Array));
  result.embed_ms_each = Math.round((performance.now() - t1) / ref.texts.length);
  result.dim = vectors[0]!.length;
  // 1.0 means the same vector as the native embedder made.
  result.cosine_with_native = vectors.map((v, i) => Math.round(cos(v, ref.vectors[i]) * 10000) / 10000);
  // Ranking: "When do we ship?" against the release claim and the Postgres claim, each way.
  result.rank_browser = [cos(vectors[1]!, vectors[0]!), cos(vectors[1]!, vectors[2]!)].map((x) => Math.round(x * 1000) / 1000);
  result.rank_native = [cos(ref.vectors[1], ref.vectors[0]), cos(ref.vectors[1], ref.vectors[2])].map((x: number) => Math.round(x * 1000) / 1000);
  // A browser vector searched against native ones: does it find the same nearest text?
  result.cross_nearest = ref.texts[[0, 2, 3, 4].map((i) => [i, cos(vectors[1]!, ref.vectors[i])] as const).sort((a, b) => b[1] - a[1])[0]![0]];
  return result;
}
run().then((r) => (out.textContent = JSON.stringify(r, null, 1))).catch((e) => (out.textContent = JSON.stringify({ error: String(e?.message ?? e) })));
