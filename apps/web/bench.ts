// The page: a thin front for the worker (worker.ts), where vine runs. It also
// holds the WebRTC connections for the worker, since a browser offers none there.
// For now it is a working test bench, not the designed app: create or join a
// context, read and add claims, share a code, and see who is linked.
import { serveRtc } from "./platform/rtc-page.js";

type Row = Record<string, any>;

// One profile per tab that asks for one (#p=two), so two tabs can be two members.
const profile = new URLSearchParams(location.hash.slice(1)).get("p") ?? "main";
const worker = new Worker("./worker.js", { type: "module", name: `vine-${profile}` });
let nextId = 1;
const waiting = new Map<number, { resolve(v: any): void; reject(e: Error): void }>();
const events: Row[] = [];
let onEvent: ((e: Row) => void) | undefined;

const rtc = serveRtc(worker);

worker.addEventListener("message", (e: MessageEvent<Row>) => {
  const m = e.data;
  if (rtc(m)) return;
  if (m.id) {
    const w = waiting.get(m.id);
    waiting.delete(m.id);
    if (m.error) w?.reject(new Error(m.error));
    else w?.resolve(m.result);
    return;
  }
  events.push(m);
  if (events.length > 500) events.shift();
  onEvent?.(m);
});
worker.addEventListener("error", (e) => show("status", `worker failed: ${e.message}`));

function ask<T = any>(method: string, params?: unknown): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = nextId++;
    waiting.set(id, { resolve, reject });
    worker.postMessage({ id, method, params });
  });
}

const $ = (id: string) => document.getElementById(id)!;
const show = (id: string, text: string) => ($(id).textContent = text);
const value = (id: string) => ($(id) as HTMLInputElement).value.trim();
let current: string | undefined;

/** A model tool or host request on the open context. */
const call = (tool: string, args: Row = {}) => ask("request", { context: current, method: "call", params: { tool, args } });
const host = (method: string, params?: unknown) => ask("request", { context: current, method, params });

async function refresh() {
  if (!current) return;
  const [info, beliefs, questions] = await Promise.all([host("info") as Promise<Row>, call("beliefs", { limit: 100 }) as Promise<Row[]>, call("open_questions") as Promise<Row[]>]);
  show("context", `${current}: you are ${info.you?.name} (${info.you?.role})`);
  $("people").replaceChildren(...(info.people ?? []).map((p: Row) => item(`${p.name} (${p.role})${p.removed_at ? ", removed" : p.online ? ", linked" : p.you ? ", you" : ""}`)));
  $("claims").replaceChildren(...beliefs.map((c) => item(`${c.text}  [${c.recorded_by}]`)));
  $("questions").replaceChildren(...questions.map((q) => item(`${q.text}  [${q.recorded_by}]`)));
  show("counts", `${beliefs.length} current claims, ${questions.length} open questions`);
}

function item(text: string) {
  const li = document.createElement("li");
  li.textContent = text;
  return li;
}

async function enter(name: string) {
  current = name;
  $("in").hidden = false;
  await refresh();
}

const guard = (f: () => Promise<unknown>) => () => f().catch((e) => show("status", `failed: ${e.message}`));

$("create").addEventListener("click", guard(async () => {
  const name = value("name");
  await ask("create", { name });
  show("status", `created '${name}'`);
  await enter(name);
}));
$("join").addEventListener("click", guard(async () => {
  show("status", "joining…");
  const r = await ask<Row>("join", { code: value("code") });
  show("status", `joined '${r.context}' as ${r.role} in ${r.seconds}s with ${r.changes} changes`);
  await enter(r.context);
}));
$("add").addEventListener("click", guard(async () => {
  await call("add_claim", { text: value("claim") });
  ($("claim") as HTMLInputElement).value = "";
  await refresh();
}));
$("share").addEventListener("click", guard(async () => show("invite", (await host("share", {}) as Row).code)));
$("find").addEventListener("click", guard(async () => {
  const rows = (await call("search", { query: value("query") })) as Row[];
  $("found").replaceChildren(...rows.map((r) => item(`${r.score}  ${r.text}`)));
}));

onEvent = (e) => {
  if (e.event === "log") return;
  void refresh();
};

// A TURN server, for networks that block direct links: kept in this browser, as `vine turn set` keeps one in a terminal.
//   localStorage.setItem("vine-ice", JSON.stringify({ servers: ["turn:user:password@host:3478"], policy: "relay" }))
let ice: Row | undefined;
try {
  ice = JSON.parse(localStorage.getItem("vine-ice") ?? "null") ?? undefined;
} catch {
  ice = undefined;
}

void ask<Row>("boot", { profile, ice }).then(async (b) => {
  show("status", `vine ${b.version} in this tab: ${b.name} (${b.fingerprint}), profile '${b.profile}'`);
  if (b.contexts.length) {
    await ask("open", { name: b.contexts[0] });
    await enter(b.contexts[0]);
  }
}).catch((e) => show("status", `failed to start: ${e.message}`));

// For tests driven from outside the page.
(window as any).vine = { ask, call, host, events, refresh, get context() { return current; }, set context(c: string | undefined) { current = c; } };
