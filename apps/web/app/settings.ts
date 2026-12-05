// What this browser was set up to do, kept in its own storage: nothing here
// goes to a server. A key for a hosted model, if one is given, is kept here
// too and sent only to the address entered with it.
import { checkGpu, type Gpu } from "../models/gpu.js";
import type { ProviderConfig } from "../models/provider.js";

export interface Settings {
  /** Set up has been done (or skipped) in this browser. */
  done: boolean;
  /** Search by meaning with the sentence model, or by words alone. */
  meaning: boolean;
  /** Put search results in the reranker's order. */
  rerank: boolean;
  chat: ProviderConfig;
}

// The reranker is on: on a real context it put the right claim first 14 times of 20 where search alone did 10 (see README.md).
/** The one chat model offered for running in the browser. */
const OFFERED = "SmolLM2-360M-Instruct-q4f16_1-MLC";
export const DEFAULTS: Settings = { done: false, meaning: true, rerank: true, chat: { kind: "webllm", model: OFFERED } };
const key = (profile: string) => `vine-settings-${profile}`;

export function loadSettings(profile: string): Settings {
  try {
    // A profile that was never set up (the example's) takes what the main one was set up with: the models are the browser's, not the profile's.
    const s: Settings = { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(key(profile)) ?? localStorage.getItem(key("main")) ?? "null") ?? {}) };
    // One model is offered for the browser now (5 Dec 2026): a browser set up with a larger one moves to it.
    return s.chat.kind === "webllm" && s.chat.model !== OFFERED ? { ...s, chat: DEFAULTS.chat } : s;
  } catch {
    return { ...DEFAULTS };
  }
}

/** Set up was done or skipped for this profile, in this browser. */
export const wasSetUp = (profile: string): boolean => localStorage.getItem(key(profile)) !== null;

export function saveSettings(profile: string, s: Settings): void {
  localStorage.setItem(key(profile), JSON.stringify(s));
}

/** What the browser can do, for the Set up screen to say before anything is fetched. */
export interface Checks {
  webgpu: boolean;
  /** What could be found out about the graphics, for saying which chat models can run here. */
  gpu: Gpu;
  storage: boolean;
  /** Bytes this page may still store, if the browser says. */
  free?: number;
  /** The browser has agreed not to clear this page's storage when space runs short, if it says. */
  persisted?: boolean;
}

export async function runChecks(): Promise<Checks> {
  const gpu = await checkGpu();
  const webgpu = gpu.adapter;
  let free: number | undefined;
  try {
    const e = await navigator.storage.estimate();
    if (e.quota !== undefined) free = e.quota - (e.usage ?? 0);
  } catch {
    free = undefined;
  }
  let persisted: boolean | undefined;
  try {
    persisted = await navigator.storage.persisted();
  } catch {
    persisted = undefined;
  }
  return { webgpu, gpu, storage: typeof navigator.storage?.getDirectory === "function", free, persisted };
}

export const gigabytes = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`;
