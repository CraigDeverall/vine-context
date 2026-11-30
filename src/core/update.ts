import { updateCommand } from "./install-kind.js";
// Is there a newer vine-context release than the one running?
//
// Vine otherwise talks to nobody central, so this is kept small: one request
// to npm's public registry for the package's latest version, at most once a
// day per machine (the answer is kept in the data folder), never waited for
// when an agent starts, and sending nothing about the person or their
// contexts. VINE_NO_UPDATE_CHECK=1 turns it off. It only says so: vine never
// updates itself.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compareVersions } from "./versions.js";

export const NO_UPDATE_CHECK_ENV = "VINE_NO_UPDATE_CHECK";
const LATEST_URL = "https://registry.npmjs.org/vine-context/latest";
const DAY_MS = 24 * 3600_000;
const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

export const updateCheckOff = (env: NodeJS.ProcessEnv = process.env): boolean => Boolean(env[NO_UPDATE_CHECK_ENV]) && env[NO_UPDATE_CHECK_ENV] !== "0";

/** The latest version on npm, or nothing if the registry can't be reached in a few seconds. */
export async function fetchLatest(): Promise<string | undefined> {
  try {
    const r = await fetch(LATEST_URL, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(4000) });
    if (!r.ok) return undefined;
    const v = ((await r.json()) as { version?: unknown }).version;
    return typeof v === "string" && VERSION.test(v) ? v : undefined;
  } catch {
    return undefined;
  }
}

interface Kept {
  latest?: string;
  checked_at?: number;
  /** The release the agent was last told about, and when: once a day is enough across all chats. */
  told?: { version: string; at: number };
}

const file = (dataDir: string) => join(dataDir, "update-check.json");

function read(dataDir: string): Kept {
  try {
    const k = JSON.parse(readFileSync(file(dataDir), "utf8"));
    return k && typeof k === "object" ? k : {};
  } catch {
    return {};
  }
}

function write(dataDir: string, k: Kept) {
  try {
    mkdirSync(dataDir, { recursive: true });
    const tmp = `${file(dataDir)}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(k) + "\n");
    renameSync(tmp, file(dataDir));
  } catch {
    // a read-only data folder: check again next time
  }
}

interface UpdateOptions {
  dataDir: string;
  /** The version running. */
  current: string;
  env?: NodeJS.ProcessEnv;
  now?: number;
  /** Ask the registry even if it was asked within the day (vine doctor). */
  fresh?: boolean;
  fetchLatest?: () => Promise<string | undefined>;
}

/** The latest release, from the day's kept answer or the registry; nothing if the check is off or the registry can't be reached. */
export async function latestRelease(o: UpdateOptions): Promise<string | undefined> {
  if (updateCheckOff(o.env)) return undefined;
  const now = o.now ?? Date.now();
  const kept = read(o.dataDir);
  if (!o.fresh && kept.latest && VERSION.test(kept.latest) && typeof kept.checked_at === "number" && now - kept.checked_at < DAY_MS && now >= kept.checked_at) return kept.latest;
  const latest = await (o.fetchLatest ?? fetchLatest)();
  if (!latest) return undefined;
  write(o.dataDir, { ...read(o.dataDir), latest, checked_at: now });
  return latest;
}

export const updateLine = (latest: string, current: string): string =>
  `vine-context ${latest} is out, and this machine runs ${current}. Update with \`${updateCommand()}\`; \`vine doctor\` then says whether the agent's plugin needs updating too.`;

/**
 * What to tell the agent when a newer release is out: once a day per machine
 * for each release, however many chats are open. Nothing otherwise.
 */
export async function updateNotice(o: UpdateOptions): Promise<string | undefined> {
  const latest = await latestRelease(o);
  if (!latest || compareVersions(latest, o.current) <= 0) return undefined;
  const now = o.now ?? Date.now();
  const kept = read(o.dataDir);
  if (kept.told?.version === latest && now - kept.told.at < DAY_MS && now >= kept.told.at) return undefined;
  write(o.dataDir, { ...kept, told: { version: latest, at: now } });
  return updateLine(latest, o.current);
}
