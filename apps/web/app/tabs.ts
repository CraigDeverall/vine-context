// Several tabs on one profile. A profile's files can be held by one worker at a
// time (platform/persist.ts), so only one tab runs vine: the first to take the
// profile's lock. Every other tab is the same app, with its requests sent to
// that tab over a BroadcastChannel and vine's events sent back the same way.
//
// When the tab that runs vine closes, its lock is released. The next tab in
// line takes it and loads itself again, as the one that runs vine now. Chats
// and the view are saved as they change, so it comes back where it was.
//
// A browser without Web Locks or BroadcastChannel gets one tab, as before.
import { connect as connectWorker, type Row, type Vine } from "./vine.js";

type Listener = Parameters<Vine["on"]>[0];
type Message =
  | { t: "ask"; tab: string; id: number; method: string; params?: unknown }
  | { t: "reply"; tab: string; id: number; result?: unknown; error?: string }
  | { t: "event"; e: { event: string; data: Row } };

/** The lock every tab of a profile asks for, and the channel they talk on. */
const shared = (profile: string) => `vine-tabs-${profile}`;

export function connect(profile: string): Vine {
  if (typeof BroadcastChannel !== "function" || !navigator.locks) return connectWorker(profile);

  const channel = new BroadcastChannel(shared(profile));
  const tab = crypto.randomUUID();
  const listeners = new Set<Listener>();
  const waiting = new Map<number, { resolve(v: any): void; reject(e: Error): void }>();
  let nextId = 1;

  /** This tab's own vine, if it is the one that runs it. */
  const mine = new Promise<Vine | undefined>((decided) => {
    void navigator.locks.request(shared(profile), { ifAvailable: true }, (lock) => {
      if (!lock) return decided(undefined);
      decided(lead());
      // Held for as long as this tab is open.
      return new Promise<never>(() => undefined);
    });
  });

  /** Runs vine in this tab, and answers the other tabs. */
  function lead(): Vine {
    const vine = connectWorker(profile);
    /** What starting vine came to: another tab that starts is told the same, since vine starts once. */
    let started: ((b: Row) => void) | undefined;
    const booted = new Promise<Row>((r) => (started = r));
    vine.on((e) => channel.postMessage({ t: "event", e } satisfies Message));
    channel.addEventListener("message", (m: MessageEvent<Message>) => {
      const a = m.data;
      if (a.t !== "ask") return;
      void (async () => {
        try {
          // What the first tab was told about the saved files (missing, or put back from the copy) was for it to say, once.
          const result = a.method === "boot" ? { ...(await booted), contexts: await vine.ask("contexts"), saved_files: 1, from_copy: false } : await vine.ask(a.method, a.params);
          channel.postMessage({ t: "reply", tab: a.tab, id: a.id, result } satisfies Message);
        } catch (e) {
          channel.postMessage({ t: "reply", tab: a.tab, id: a.id, error: String((e as Error)?.message ?? e) } satisfies Message);
        }
      })();
    });
    return {
      ...vine,
      ask: async (method, params) => {
        const result = await vine.ask(method, params);
        if (method === "boot") started?.(result as Row);
        return result;
      },
    };
  }

  // A tab that doesn't run vine: replies and events come over the channel.
  channel.addEventListener("message", (m: MessageEvent<Message>) => {
    const a = m.data;
    if (a.t === "event") for (const f of listeners) f(a.e);
    if (a.t !== "reply" || a.tab !== tab) return;
    const w = waiting.get(a.id);
    waiting.delete(a.id);
    if (a.error) w?.reject(new Error(a.error));
    else w?.resolve(a.result);
  });
  void mine.then((vine) => {
    if (vine) return void vine.on((e) => listeners.forEach((f) => f(e)));
    // In line for the lock: it comes when the tab that runs vine has closed.
    void navigator.locks.request(shared(profile), () => location.reload());
  });

  const ask = async <T>(method: string, params?: unknown): Promise<T> => {
    const vine = await mine;
    if (vine) return vine.ask<T>(method, params);
    return new Promise<T>((resolve, reject) => {
      const id = nextId++;
      waiting.set(id, { resolve, reject });
      channel.postMessage({ t: "ask", tab, id, method, params } satisfies Message);
    });
  };
  return {
    ask,
    call: (context, tool, args = {}) => ask("request", { context, method: "call", params: { tool, args } }),
    host: (context, method, params) => ask("request", { context, method, params }),
    on(f) {
      listeners.add(f);
      return () => listeners.delete(f);
    },
  };
}
