// The page's line to the worker, where vine runs (worker.ts). It also holds
// the WebRTC connections for the worker, since a browser offers none there.
import { serveRtc } from "../platform/rtc-page.js";

export type Row = Record<string, any>;
type Listener = (e: { event: string; data: Row }) => void;

export interface Vine {
  /** A request to the worker itself: boot, create, join, open, prepare_models, stats … */
  ask<T = any>(method: string, params?: unknown): Promise<T>;
  /** One of the model's tools on a context: add_claim, search, beliefs … */
  call<T = any>(context: string, tool: string, args?: Row): Promise<T>;
  /** Anything else the context's host answers: info, share, status, take_back … */
  host<T = any>(context: string, method: string, params?: unknown): Promise<T>;
  /** Hears what the worker reports: changed, peers, joined, download, recovering … Returns how to stop. */
  on(f: Listener): () => void;
}

export function connect(profile: string): Vine {
  const worker = new Worker("./worker.js", { type: "module", name: `vine-${profile}` });
  const rtc = serveRtc(worker);
  let nextId = 1;
  const waiting = new Map<number, { resolve(v: any): void; reject(e: Error): void }>();
  const listeners = new Set<Listener>();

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
    for (const f of listeners) f(m as { event: string; data: Row });
  });

  const ask = <T>(method: string, params?: unknown) =>
    new Promise<T>((resolve, reject) => {
      const id = nextId++;
      waiting.set(id, { resolve, reject });
      worker.postMessage({ id, method, params });
    });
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
