// A test that runs by itself when the page opens, for checking a browser that
// can't be driven from outside (Safari): it starts vine in a worker, makes a
// context, runs the model's tools, and, if the local test server has a join
// code (serve.mjs --test-dir), joins a terminal host and syncs both ways.
// Each step's result goes on the page and back to the server (POST /test/report).
import { serveRtc } from "./platform/rtc-page.js";

type Row = Record<string, any>;
// #p=name runs it on another profile: a fresh start, beside a tab that still has the first open.
const profile = new URLSearchParams(location.hash.slice(1)).get("p") ?? "selftest";
const only = new URLSearchParams(location.hash.slice(1)).get("only");
const worker = new Worker("./worker.js", { type: "module", name: "vine-selftest" });
const rtc = serveRtc(worker);
let nextId = 1;
const waiting = new Map<number, { resolve(v: any): void; reject(e: Error): void }>();
const logs: string[] = [];
worker.addEventListener("message", (e: MessageEvent<Row>) => {
  const m = e.data;
  if (rtc(m)) return;
  if (m.id) {
    const w = waiting.get(m.id);
    waiting.delete(m.id);
    if (m.error) w?.reject(new Error(m.error));
    else w?.resolve(m.result);
  } else if (m.event === "log") logs.push(m.data.msg);
});
const ask = <T = any>(method: string, params?: unknown) =>
  new Promise<T>((resolve, reject) => {
    const id = nextId++;
    waiting.set(id, { resolve, reject });
    worker.postMessage({ id, method, params });
  });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const secs = (t0: number) => Math.round((performance.now() - t0) / 100) / 10;

// The page runs twice: once on a fresh profile, then again after reloading itself, as a returning visit.
const firstVisit = sessionStorage.getItem(`vine-selftest-${profile}`);
const report: Row = { browser: navigator.userAgent, visit: firstVisit ? "returning" : "first", started: new Date().toISOString(), steps: {} };
if (firstVisit) report.first_visit = JSON.parse(firstVisit);
const out = document.getElementById("out")!;
async function step(name: string, f: () => Promise<unknown>) {
  const t0 = performance.now();
  try {
    const result = await f();
    report.steps[name] = { ok: true, seconds: secs(t0), result };
  } catch (e) {
    report.steps[name] = { ok: false, seconds: secs(t0), error: String((e as Error)?.message ?? e) };
  }
  out.textContent = JSON.stringify(report, null, 1);
  await fetch("./test/report", { method: "POST", body: JSON.stringify(report) }).catch(() => undefined);
}

async function run() {
  let boot: Row = {};
  await step("start vine in a worker (OPFS files, identity)", async () => (boot = await ask("boot", { profile })));
  const call = (context: string, tool: string, args: Row = {}) => ask("request", { context, method: "call", params: { tool, args } });

  if (only !== "sync") await step("a context of its own on Relate (WASM, OPFS)", async () => {
    const returning = boot.contexts?.includes("selftest");
    await ask(returning ? "open" : "create", { name: "selftest" });
    const before = ((await call("selftest", "beliefs", { limit: 200 })) as Row[]).length;
    const q = await call("selftest", "ask_question", { text: "Where do we hold the offsite?" });
    const decision = await call("selftest", "add_claim", { text: "We book the Orangery", answers: [q.id] });
    const fits = await call("selftest", "add_claim", { text: "The Orangery fits the budget", supports: [decision.id] });
    const quote = await call("selftest", "add_claim", { text: "The Orangery quoted 1,800", supports: [fits.id] });
    const dearer = await call("selftest", "add_claim", { text: "The Orangery now quotes 2,600", replaces: [quote.id], supports: [fits.id] });
    const basis = (await call("selftest", "basis", { id: decision.id })) as Row[];
    const whatIf = (await call("selftest", "what_if", { id: dearer.id })) as Row;
    const review = (await call("selftest", "review", {})) as Row;
    const found = (await call("selftest", "search", { query: "how much did the venue quote?" })) as Row[];
    const path = (await call("selftest", "connection", { from: quote.id, to: q.id })) as Row;
    if (firstVisit && before === 0) throw new Error("nothing was kept from the first visit");
    return {
      claims_from_an_earlier_visit: before,
      basis_steps: basis.map((b) => b.steps),
      what_if_brings_back: whatIf.current_again.map((c: Row) => c.text),
      shaky: review.shaky.map((c: Row) => [c.text, c.weak_links]),
      search_top: found[0]?.text,
      connection_steps: path.steps,
    };
  });

  if (only !== "sync") await step("a storage failure: the store is rebuilt from the log and the write goes through", async () => {
    const before = ((await call("selftest", "beliefs", { limit: 200 })) as Row[]).length;
    await ask("fail_store", { context: "selftest" });
    const made = await call("selftest", "add_claim", { text: `Written through a storage failure at ${new Date().toISOString()}` });
    const after = ((await call("selftest", "beliefs", { limit: 200 })) as Row[]).length;
    const stats = (await ask("stats")) as Row;
    if (after !== before + 1) throw new Error(`${before} claims before, ${after} after`);
    if (!stats.reopened) throw new Error("the store was not reopened");
    // And the rebuilt store answers the tools that follow links.
    const found = (await call("selftest", "search", { query: "storage failure" })) as Row[];
    return { claims_before: before, claims_after: after, store_reopened: stats.reopened, new_claim_found: found.some((f) => f.id === made.id) };
  });

  /** Waits until every claim and question in a context has a search vector (the worker fills them in). */
  const vectorsFilled = async (context: string) => {
    for (let i = 0; i < 240; i++) {
      const v = (await ask("vectors", { context })) as Row;
      if (v.items > 0 && v.have === v.items) return v;
      await wait(250);
    }
    throw new Error(`not every item got a vector: ${JSON.stringify(await ask("vectors", { context }))}; model ${JSON.stringify(((await ask("stats")) as Row).model)}`);
  };
  if (only !== "sync") await step("search by meaning with the sentence model", async () => {
    await call("selftest", "add_claim", { text: "The launch party is on the last Friday of March." });
    await call("selftest", "add_claim", { text: "Invoices are paid within thirty days." });
    // The store was rebuilt a step ago, so its older items have no vector until the worker fills them in.
    const vectors = await vectorsFilled("selftest");
    // No word in common with the claim it should find.
    const found = (await call("selftest", "search", { query: "When is the celebration?", kind: "claim" })) as Row[];
    if (!/launch party/.test(found[0]?.text ?? "")) throw new Error(`top result was: ${found[0]?.text}`);
    const model = ((await ask("stats")) as Row).model;
    return { top: found[0]!.text, vectors, model_load_ms: model.load_ms, vectors_made: model.made };
  });

  const code = firstVisit ? "returning" : await fetch("./test/code").then((r) => (r.ok ? r.text() : "")).catch(() => "");
  if (!code.trim() || (firstVisit && !boot.contexts?.includes("mesh-test"))) return void (report.sync = "no join code on the test server: the sync steps were not run");
  let context = "";
  await step("join a terminal host with its code", async () => {
    if (boot.contexts?.includes("mesh-test")) {
      await ask("open", { name: "mesh-test" });
      context = "mesh-test";
      return { already_joined: true };
    }
    const r = await ask<Row>("join", { code: code.trim() });
    context = r.context;
    return r;
  });
  if (!context) return;
  const marker = `Written in ${/Version\/[\d.]+ .*Safari/.test(navigator.userAgent) ? "Safari" : /Firefox/.test(navigator.userAgent) ? "Firefox" : "Chromium"} at ${new Date().toISOString()}`;
  await step("link to the host over the mesh", async () => {
    for (let i = 0; i < 240; i++) {
      const s = (await ask("request", { context, method: "status" })) as Row;
      const link = (s.links ?? []).find((l: Row) => l.state === "active");
      if (link) return { with: link.name, route: link.route ?? "not reported" };
      await wait(250);
    }
    throw new Error("no link after 60 s");
  });
  await step("write a claim here; the host has it", async () => {
    await call(context, "add_claim", { text: marker });
    for (let i = 0; i < 120; i++) {
      const state = await fetch("./test/state").then((r) => r.json()).catch(() => ({ claims: [] }));
      if ((state.claims ?? []).some((c: string) => c.includes(marker))) return { host_has_it: true };
      await wait(500);
    }
    throw new Error("the host did not get it within 60 s");
  });
  await step("the host writes a claim; this tab has it", async () => {
    const text = `Written in the terminal for ${marker}`;
    await fetch("./test/say", { method: "POST", body: text });
    for (let i = 0; i < 120; i++) {
      const claims = (await call(context, "beliefs", { limit: 200 })) as Row[];
      if (claims.some((c) => c.text === text)) return { claims: claims.length, from: claims.find((c) => c.text === text)!.recorded_by };
      await wait(500);
    }
    throw new Error("it did not arrive within 60 s");
  });
  await step("claims from the host are found by meaning too", async () => {
    const vectors = await vectorsFilled(context);
    const found = (await call(context, "search", { query: "which datastore was picked?", kind: "claim" })) as Row[];
    if (!/Postgres/.test(found[0]?.text ?? "")) throw new Error(`top result was: ${found[0]?.text}`);
    return { top: found[0]!.text, vectors };
  });
}

run()
  .catch((e) => (report.error = String(e?.message ?? e)))
  .finally(async () => {
    report.finished = new Date().toISOString();
    report.log = logs.slice(-12);
    report.passed = Object.values(report.steps as Row).every((s: Row) => s.ok) && !report.error && (!firstVisit || report.first_visit.passed);
    out.textContent = JSON.stringify(report, null, 1);
    document.title = report.passed ? "selftest passed" : "selftest FAILED";
    await fetch("./test/report", { method: "POST", body: JSON.stringify(report) }).catch(() => undefined);
    if (!firstVisit && !new URLSearchParams(location.hash.slice(1)).has("once")) {
      sessionStorage.setItem(`vine-selftest-${profile}`, JSON.stringify({ passed: report.passed, steps: report.steps }));
      // Let the last write be saved, then come back as a returning visit.
      setTimeout(() => location.reload(), 1500);
    }
  });
