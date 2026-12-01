// Scores the chat (models/chat.ts) the way the app runs it: a real context in
// the worker, vine's own search (the sentence model, full text, the reranker),
// and the options the app uses. It runs by itself when the page opens.
//
//   chattest.html#m=<model>&set=<names>&tag=<label>
//
//   m     a model in the browser (default Qwen3.5-0.8B-q4f16_1-MLC), or
//         openai:<model>, which goes through the local test server
//         (serve.mjs --test-dir, started with OPENAI_API_KEY set). The key
//         stays in the server; the page never has it.
//   set   one or more of the sets in chat-test/sets.ts, comma separated
//         (default bakery).
//   tag   a label for this run, in the file name of what is saved.
//   p     another profile, for a fresh store.
//
// Each set's notebook is seeded once into a context of its own and left as it
// is: a turn says what it would do, and the test doesn't do it, so every
// message meets the same notebook. For every message the page keeps the whole
// of what went in and came out: the message, each search's query and results
// with their scores, each raw reply, and what the turn would have done. It is
// posted to the test server (POST /test/save) when a set finishes.
import { SETS, type Case } from "./chat-test/sets.js";
import { APP_OPTIONS, asItems, kindAsk, linkAsk, SEARCH_LIMIT, turn, type Notebook, type Turn } from "./models/chat.js";
import { makeProvider, messages, type Ask, type ChatProvider } from "./models/provider.js";
import { connect, type Row } from "./app/vine.js";

const hash = new URLSearchParams(location.hash.slice(1));
const modelId = hash.get("m") ?? "Qwen3.5-0.8B-q4f16_1-MLC";
const setNames = (hash.get("set") ?? "bakery").split(",").filter((s) => s in SETS);
const tag = (hash.get("tag") ?? "run").replace(/[^a-z0-9-]/gi, "");
const profile = hash.get("p") ?? "chattest";
const out = document.getElementById("out")!;
const summary: Row = { model: modelId, tag, started: new Date().toISOString(), runs: {} };
const show = () => (out.textContent = JSON.stringify(summary, null, 1));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A hosted model, through the test server. No temperature is sent: OpenAI's newer models take only their default. */
function hosted(model: string): ChatProvider {
  return {
    label: model,
    async prepare() {},
    async complete(a: Ask) {
      const body: Row = { model, messages: messages(a), max_completion_tokens: 2000 };
      if (a.schema) body.response_format = { type: "json_schema", json_schema: { name: "reply", strict: true, schema: a.schema } };
      const res = await fetch("./test/openai", { method: "POST", body: JSON.stringify(body) });
      const json = (await res.json()) as Row;
      if (!res.ok) throw new Error(`${res.status}: ${String(json.error?.message ?? "").slice(0, 300)}`);
      return String(json.choices?.[0]?.message?.content ?? "");
    },
  };
}

/** How long the page spent hidden. A hidden tab's page runs as a background page, so its timings may not be a visible tab's. */
let hiddenSince = document.visibilityState === "hidden" ? performance.now() : -1;
let hiddenMs = 0;
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") hiddenSince = performance.now();
  else if (hiddenSince >= 0) (hiddenMs += performance.now() - hiddenSince), (hiddenSince = -1);
});
const hiddenSoFar = () => Math.round(hiddenMs + (hiddenSince >= 0 ? performance.now() - hiddenSince : 0));

/**
 * #probe=1: where a model step's time goes, from WebLLM's own figures (reading the prompt, writing the reply,
 * setting up the JSON grammar), for the asks the chat makes. Calls the engine directly with provider.ts's options.
 */
async function probe() {
  const { CreateMLCEngine } = await import("@mlc-ai/web-llm");
  summary.loading = "the chat model";
  show();
  const engine = await CreateMLCEngine(modelId);
  delete summary.loading;
  const calls: Row[] = [];
  summary.calls = calls;
  const call = async (label: string, a: Ask) => {
    const t0 = performance.now();
    const r = await engine.chat.completions.create({
      messages: messages(a) as any,
      temperature: 0,
      max_tokens: a.maxTokens ?? 120,
      ...(a.schema ? { response_format: { type: "json_object", schema: JSON.stringify(a.schema) } as any } : {}),
      extra_body: { enable_thinking: false },
    } as any);
    const u = r.usage as Row;
    calls.push({ label, ms: Math.round(performance.now() - t0), prompt: u.prompt_tokens, out: u.completion_tokens, first_token_s: +u.extra.time_to_first_token_s.toFixed(3), prefill_tps: Math.round(u.extra.prefill_tokens_per_s), decode_tps: Math.round(u.extra.decode_tokens_per_s), grammar_s: +(u.extra.grammar_init_s ?? 0).toFixed(3), hidden: document.visibilityState === "hidden" });
    show();
  };
  const says = ["Who brings our flour?", "Jonas has the spare shop keys now.", "We haven't figured out whether we need a licence for the pavement tables.", "Thanks a lot!"];
  const target = { id: "x", kind: "claim" as const, text: "The sourdough loaf sells for 6.50." };
  for (const s of says) await call("kind", kindAsk(s, APP_OPTIONS));
  for (const s of says) await call("kind, no examples", { ...kindAsk(s, APP_OPTIONS), examples: [] });
  for (const s of says) await call("kind, first 8 examples", { ...kindAsk(s, APP_OPTIONS), examples: kindAsk(s, APP_OPTIONS).examples!.slice(8) });
  for (const s of says) await call("kind, no schema", { ...kindAsk(s, APP_OPTIONS), schema: undefined });
  for (const s of says.slice(0, 3)) {
    await call("link, after kind", linkAsk("The sourdough price is going up to 7.00.", target));
    await call("kind, after link", kindAsk(s, APP_OPTIONS));
  }
  for (const s of says.slice(0, 3)) await call("link, after link", linkAsk(s, target));
  summary.hidden_ms = hiddenSoFar();
  summary.finished = new Date().toISOString();
  show();
  await fetch(`./test/save?name=${encodeURIComponent(`probe.${modelId.replace(/[^a-z0-9.-]/gi, "_")}.${tag}`)}`, { method: "POST", body: JSON.stringify(summary, null, 1) });
  document.title = "chat test done";
}

async function main() {
  if (hash.get("probe")) return probe();
  const vine = connect(profile);
  const boot = await vine.ask<Row>("boot", { profile, embedder: "model", rerank: true, defer: true });
  summary.loading = "the sentence model and the reranker";
  show();
  const models = await vine.ask<Row>("prepare_models", { embedder: true, reranker: true });
  summary.search = { embedder: models.embedder, reranker: models.reranker };

  const provider = modelId.startsWith("openai:") ? hosted(modelId.slice(7)) : makeProvider({ kind: "webllm", model: modelId })!;
  const t0 = performance.now();
  await provider.prepare((fraction, text) => {
    summary.loading = `${Math.round(fraction * 100)}% ${text.slice(0, 100)}`;
    show();
  });
  delete summary.loading;
  summary.load_s = Math.round((performance.now() - t0) / 100) / 10;

  for (const name of setNames) {
    const set = SETS[name]!;
    const context = `chat-${name}`;
    // Seeded on the first run, reopened after: the ids are vine's, so the keys are matched to them by text.
    if (boot.contexts?.includes(context)) await vine.ask("open", { name: context });
    else {
      await vine.ask("create", { name: context });
      for (const item of set.items) await vine.call(context, item.kind === "claim" ? "add_claim" : "ask_question", { text: item.text });
    }
    const held = [...(await vine.call<Row[]>(context, "beliefs", { limit: 200 })), ...(await vine.call<Row[]>(context, "open_questions", { limit: 200 }))];
    const idOf = new Map<string, string>();
    for (const item of set.items) {
      const row = held.find((h) => h.text === item.text);
      if (!row) throw new Error(`'${context}' does not hold "${item.text}": the set changed since it was seeded. Run with #p=<another profile>.`);
      idOf.set(item.key, String(row.id));
    }
    if (held.length !== set.items.length) throw new Error(`'${context}' holds ${held.length} items and the set has ${set.items.length}. Run with #p=<another profile>.`);
    for (let i = 0; ; i++) {
      const v = (await vine.ask<Row>("vectors", { context })) as Row;
      if (v.items > 0 && v.have === v.items) break;
      if (i > 240) throw new Error(`not every item got a search vector: ${JSON.stringify(v)}`);
      await wait(250);
    }

    /** What each search of the turn in hand asked for and got back. */
    let searches: { query: string; results: Row[] }[] = [];
    const notebook: Notebook = {
      async search(query) {
        const rows = (await vine.call<Row[]>(context, "search", { query, limit: SEARCH_LIMIT })) ?? [];
        searches.push({ query, results: rows.map((r) => ({ id: r.id, kind: r.kind, text: r.text, score: r.score, rerank: r.rerank })) });
        return asItems(rows);
      },
    };

    const rows: Row[] = [];
    const result: Row = { model: modelId, set: name, tag, options: APP_OPTIONS, search: summary.search, load_s: summary.load_s, browser: navigator.userAgent, started: new Date().toISOString(), ids: Object.fromEntries(idOf), rows };
    const key = `${name}.${tag}`;
    for (const [i, c] of set.cases.entries()) {
      const start = performance.now();
      searches = [];
      let t: Turn | undefined;
      let error: string | undefined;
      try {
        t = await turn(provider, c.say, notebook, APP_OPTIONS);
      } catch (e) {
        error = String((e as Error)?.message ?? e).slice(0, 300);
      }
      const want = Array.isArray(c.link) ? [c.link[0], idOf.get(c.link[1])] : c.link;
      const tool = t?.tool === c.tool;
      const text = String(c.tool === "search" ? (t?.reply ?? "") : (t?.args.text ?? "")).toLowerCase();
      const content = tool && (c.has ?? []).every((w) => text.includes(w));
      const made = t ? (["answers", "replaces", "supports"].map((h) => (t!.args[h]?.length ? [h, t!.args[h][0]] : null)).find(Boolean) ?? "none") : "none";
      const link = !c.link || JSON.stringify(made) === JSON.stringify(want);
      rows.push({
        n: i + 1,
        say: c.say,
        expect: { tool: c.tool, has: c.has ?? [], link: want ?? null },
        tool,
        content,
        link,
        ok: tool && content && link,
        ms: Math.round(performance.now() - start),
        searches,
        replies: t?.steps ?? [],
        did: t ? { tool: t.tool, args: t.args, reply: t.reply ?? null, ...(t.tool === "search" ? { shown: t.found?.map((f) => f.text), unanswered: Boolean(t.unanswered) } : {}) } : { error },
      });
      summary.runs[key] = score(result, set.cases);
      show();
    }
    Object.assign(result, score(result, set.cases), { finished: new Date().toISOString(), hidden_ms: hiddenSoFar() });
    summary.runs[key] = { ...score(result, set.cases), misses: rows.filter((r) => !r.ok).map((r) => `${r.n}. ${r.say.slice(0, 50)} -> ${r.did.tool ?? r.did.error}${r.tool ? (r.content ? " (link)" : " (text)") : ""}`) };
    show();
    const saved = await fetch(`./test/save?name=${encodeURIComponent(`${modelId.replace(/[^a-z0-9.-]/gi, "_")}.${key}`)}`, { method: "POST", body: JSON.stringify(result, null, 1) }).catch(() => undefined);
    summary.runs[key].saved = Boolean(saved?.ok);
    show();
  }
  summary.finished = new Date().toISOString();
  show();
  document.title = "chat test done";
}

function score(result: Row, cases: Case[]) {
  const rows = result.rows as Row[];
  const linked = rows.filter((_, i) => Array.isArray(cases[i]!.link));
  return {
    done: rows.length,
    right_action: rows.filter((r) => r.tool).length,
    fully_right: rows.filter((r) => r.ok).length,
    links_right: `${linked.filter((r) => r.ok).length}/${linked.length}`,
    links_it_should_not_have_made: rows.filter((r, i) => cases[i]!.link === "none" && r.tool && !r.link).length,
    answers_right: `${rows.filter((r, i) => cases[i]!.tool === "search" && r.ok).length}/${rows.filter((_, i) => cases[i]!.tool === "search").length}`,
    median_ms: [...rows.map((r) => r.ms)].sort((a, b) => a - b)[Math.floor(rows.length / 2)],
    errors: rows.filter((r) => r.did.error).length,
  };
}

main().catch((e) => {
  summary.error = String(e?.message ?? e);
  show();
  document.title = "chat test FAILED";
});
