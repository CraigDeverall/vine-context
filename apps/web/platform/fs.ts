// node:fs for a browser worker: the synchronous calls vine makes, over files
// held in memory. vine reads and writes small files (the change log, the
// identity, the group, invites) and expects each call to be done when it
// returns, which no browser file API offers on its own.
//
// What is under PERSIST is written through to one OPFS file a moment after it
// changes (persist.ts), and read back before vine starts. The Relate store is
// not here: the WASM build keeps its own OPFS files.
import { Buffer } from "buffer";
import { dirname, normalize } from "./path.js";

const files = new Map<string, Uint8Array>();
const dirs = new Set<string>(["/"]);
let changed: ((path: string) => void) | undefined;

/** Called with each path that is written, renamed or removed. */
export function onChange(f: (path: string) => void) {
  changed = f;
}

/** Every file under a folder, for saving. */
export function snapshot(under: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [p, b] of files) if (p.startsWith(under)) out[p] = Buffer.from(b).toString("base64");
  return out;
}

/** Puts files in place without reporting a change: what was saved, and the files vine ships with. */
export function seed(entries: Record<string, string | Uint8Array>, encoding: "utf8" | "base64" = "utf8") {
  for (const [p, v] of Object.entries(entries)) {
    const path = normalize(p);
    mkdirSync(dirname(path), { recursive: true });
    files.set(path, typeof v === "string" ? Buffer.from(v, encoding) : v);
  }
}

function fail(code: string, call: string, path: string): never {
  throw Object.assign(new Error(`${code}: ${call} '${path}'`), { code, path });
}
const touched = (p: string) => changed?.(p);
const encodingOf = (o: unknown): string | undefined => (typeof o === "string" ? o : ((o as { encoding?: string } | undefined)?.encoding ?? undefined));
const bytes = (v: string | Uint8Array, o?: unknown): Uint8Array => (typeof v === "string" ? Buffer.from(v, (encodingOf(o) ?? "utf8") as BufferEncoding) : v);

export function existsSync(p: string): boolean {
  const path = normalize(p);
  return files.has(path) || dirs.has(path);
}

export function readFileSync(p: string, o?: unknown): any {
  const path = normalize(p);
  const b = files.get(path);
  if (!b) fail(dirs.has(path) ? "EISDIR" : "ENOENT", "open", path);
  const enc = encodingOf(o);
  return enc ? Buffer.from(b).toString(enc as BufferEncoding) : Buffer.from(b);
}

export function writeFileSync(p: string, data: string | Uint8Array, o?: unknown): void {
  const path = normalize(p);
  if (!dirs.has(dirname(path))) fail("ENOENT", "open", path);
  files.set(path, bytes(data, o).slice());
  touched(path);
}

export function appendFileSync(p: string, data: string | Uint8Array, o?: unknown): void {
  const path = normalize(p);
  if (!dirs.has(dirname(path))) fail("ENOENT", "open", path);
  const before = files.get(path) ?? new Uint8Array(0);
  const more = bytes(data, o);
  const all = new Uint8Array(before.length + more.length);
  all.set(before);
  all.set(more, before.length);
  files.set(path, all);
  touched(path);
}

export function mkdirSync(p: string, o?: { recursive?: boolean }): void {
  const path = normalize(p);
  if (dirs.has(path)) {
    if (o?.recursive) return;
    fail("EEXIST", "mkdir", path);
  }
  const parent = dirname(path);
  if (!dirs.has(parent)) {
    if (!o?.recursive) fail("ENOENT", "mkdir", path);
    mkdirSync(parent, o);
  }
  dirs.add(path);
}

export function mkdtempSync(prefix: string): string {
  const path = normalize(prefix + Math.random().toString(36).slice(2, 8));
  mkdirSync(path, { recursive: true });
  return path;
}

export function renameSync(a: string, b: string): void {
  const [from, to] = [normalize(a), normalize(b)];
  const file = files.get(from);
  if (file) {
    files.delete(from);
    files.set(to, file);
    touched(from);
    touched(to);
    return;
  }
  if (!dirs.has(from)) fail("ENOENT", "rename", from);
  for (const d of [...dirs])
    if (d === from || d.startsWith(from + "/")) {
      dirs.delete(d);
      dirs.add(to + d.slice(from.length));
    }
  for (const [p, f] of [...files])
    if (p.startsWith(from + "/")) {
      files.delete(p);
      files.set(to + p.slice(from.length), f);
      touched(p);
      touched(to + p.slice(from.length));
    }
}

export function unlinkSync(p: string): void {
  const path = normalize(p);
  if (!files.delete(path)) fail("ENOENT", "unlink", path);
  touched(path);
}

export function rmSync(p: string, o?: { recursive?: boolean; force?: boolean }): void {
  const path = normalize(p);
  if (files.delete(path)) return touched(path);
  if (!dirs.has(path)) {
    if (o?.force) return;
    fail("ENOENT", "rm", path);
  }
  if (!o?.recursive) fail("EISDIR", "rm", path);
  for (const d of [...dirs]) if (d === path || d.startsWith(path + "/")) dirs.delete(d);
  for (const f of [...files.keys()])
    if (f.startsWith(path + "/")) {
      files.delete(f);
      touched(f);
    }
}

export function copyFileSync(a: string, b: string): void {
  writeFileSync(b, readFileSync(a));
}

export function readdirSync(p: string): string[] {
  const path = normalize(p);
  if (!dirs.has(path)) fail("ENOENT", "scandir", path);
  const prefix = path === "/" ? "/" : path + "/";
  const names = new Set<string>();
  for (const e of [...files.keys(), ...dirs]) if (e.startsWith(prefix) && e !== path) names.add(e.slice(prefix.length).split("/")[0]!);
  return [...names].sort();
}

export function statSync(p: string) {
  const path = normalize(p);
  const file = files.get(path);
  if (!file && !dirs.has(path)) fail("ENOENT", "stat", path);
  return { isFile: () => Boolean(file), isDirectory: () => !file, size: file?.length ?? 0, mtimeMs: 0, mtime: new Date(0) };
}

// Permissions and file handles mean nothing here.
export function chmodSync(): void {}
export function openSync(): number {
  return 0;
}
export function closeSync(): void {}
export const realpathSync = (p: string) => normalize(p);

export default { existsSync, readFileSync, writeFileSync, appendFileSync, mkdirSync, mkdtempSync, renameSync, unlinkSync, rmSync, copyFileSync, readdirSync, statSync, chmodSync, openSync, closeSync, realpathSync };
