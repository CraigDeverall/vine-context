// @relate/relate-wasm behind the shape of the native @relate/relate module
// that src/core/graph.ts uses. The bundler points src/core/relate.ts here, and
// vitest.wasm.config.ts runs vine's model tests on it.
//
// What differs, and what this does about it:
//   - One class (RelateDb), `execute` returns a JSON envelope; errors are in the
//     envelope, not thrown. Here: wrapped as Database/Connection, errors thrown.
//   - No transactions at all (BEGIN does not parse). Here: begin/commit do nothing;
//     rollback puts back the property writes seen since begin (enough for `what_if`).
//     A rollback after any other write can't be honoured: the store is then marked
//     broken, as it is after a storage error.
//   - A broken store is rebuilt, not repaired: vine's change log is the truth and
//     the store is made from it. `onBroken` tells the worker, which stops the host,
//     calls reopenStore (a fresh, empty database under the same connection) and
//     starts the host again; vine then rebuilds the store from its log.
//   - Hybrid search (SEARCH ... COMBINE ... USING WRRF) is refused. Here: the two
//     searches are run apart and fused with the same weighted reciprocal rank.
//   - Values come back as plain JSON (dates and date-times as ISO strings).
import init, { RelateDb } from "@relate/relate-wasm";

export class RelateError extends Error {}
// The native module's value classes: nothing from the WASM build is one, so toJson passes values through.
export class CypherDate {}
export class CypherDateTime {}
export class CypherLocalDateTime {}
export class CypherFloat {}
export class CypherVector {}

type Row = Record<string, any>;
const COMBINE =
  /MATCH \((\w+):([\w|]+)\) SEARCH \1 IN \(COMBINE \(\s*VECTOR INDEX (\w+) FOR (\$\w+) LIMIT (\d+) WEIGHT (\d+),\s*FULLTEXT INDEX (\w+) FOR (\$\w+) LIMIT (\d+) WEIGHT (\d+)\s*\) USING WRRF WITH CONSTANT (\d+) LIMIT (\d+)\) SCORE AS (\w+)/;
const SET_PROP = /MATCH \((\w+)(:[\w|]+)? \{id: (\$\w+)\}\)\s+SET \1\.(\w+) = /;
const ISO_MOMENT = /^\d{4}-\d\d-\d\dT/;
/** What Relate says when what is on disk may not be what it was told to write. */
const STORAGE = /storage error|close and reopen/i;

export const counts = { statements: 0, fused: 0, undone: 0, broken: 0, reopened: 0, discarded: 0 };

let brokenListener: ((dir: string, why: string) => void) | undefined;
/** Called once each time a store breaks (a storage error, or a rollback that can't be honoured). */
export function onBroken(f: (dir: string, why: string) => void) {
  brokenListener = f;
}

/** One store: the database can be replaced under it (reopenStore) while vine keeps its connection. */
class DatabaseHandle {
  broken: string | undefined;
  /** Tests: the next statement fails as a storage error would. */
  failNext = false;
  constructor(
    public db: RelateDb,
    readonly dir: string,
    readonly opfs?: string,
  ) {}
  connect() {
    return new Connection(this);
  }
  checkpoint() {}
  break(why: string) {
    if (this.broken) return;
    this.broken = why;
    counts.broken++;
    brokenListener?.(this.dir, why);
  }
}

class Connection {
  /** Inside a "transaction": how to put back each property written, and whether something else was written. */
  private undo: (() => void)[] | undefined;
  private wrote = false;
  constructor(private handle: DatabaseHandle) {}

  private run(cypher: string, params: Row = {}, undoable = false): { rows: Row[] } {
    const h = this.handle;
    if (h.broken) throw new RelateError(`storage error: the store is being rebuilt (${h.broken})`);
    counts.statements++;
    let env: Row;
    if (h.failNext) {
      h.failNext = false;
      env = { error: "storage error: uncertain WAL outcome (made up by a test); close and reopen" };
    } else env = JSON.parse(h.db.execute(cypher, JSON.stringify(params)));
    if (env.error) {
      if (STORAGE.test(env.error)) h.break(env.error);
      throw new RelateError(env.error);
    }
    if (this.undo && !undoable && Object.values(env.stats ?? {}).some((n) => Number(n) > 0)) this.wrote = true;
    return { rows: env.rows };
  }

  query(cypher: string, params: Row = {}): { rows: Row[] } {
    const m = COMBINE.exec(cypher);
    if (m) return this.fused(cypher, params, m);
    // Inside a "transaction": remember a property's old value, to put back on rollback.
    const s = this.undo && SET_PROP.exec(cypher);
    if (s && !/,|\bSET\b[\s\S]*\bSET\b/.test(cypher.slice(s.index + s[0].length))) {
      const label = s[2] ?? "";
      const prop = s[4]!;
      const id = params[s[3]!.slice(1)];
      const before = this.run(`MATCH (n${label} {id: $id}) RETURN n.${prop} AS v`, { id }).rows;
      if (before.length) {
        const v = before[0]!.v;
        const value = typeof v === "string" && ISO_MOMENT.test(v) ? "datetime($v)" : "$v";
        this.undo!.push(() => void this.run(`MATCH (n${label} {id: $id}) SET n.${prop} = ${value}`, { id, v }, true));
      }
      return this.run(cypher, params, true);
    }
    return this.run(cypher, params);
  }

  /** The two searches apart, fused by weighted reciprocal rank, then the rest of the query over the fused list. */
  private fused(cypher: string, params: Row, m: RegExpExecArray): { rows: Row[] } {
    counts.fused++;
    const whole = m[0];
    const n = m[1]!;
    const labels = m[2]!;
    const k = Number(m[11]);
    const scores = new Map<number, number>();
    const add = (kind: string, index: string, param: string, limit: string, weight: string) => {
      const value = params[param.slice(1)];
      if (value === null || value === undefined) return;
      const rows = this.run(`MATCH (n:${labels}) SEARCH n IN (${kind} INDEX ${index} FOR $q LIMIT ${limit}) SCORE AS s RETURN id(n) AS nid ORDER BY s DESC`, { q: value }).rows;
      rows.forEach((r, i) => scores.set(r.nid, (scores.get(r.nid) ?? 0) + Number(weight) / (k + i + 1)));
    };
    add("VECTOR", m[3]!, m[4]!, m[5]!, m[6]!);
    add("FULLTEXT", m[7]!, m[8]!, m[9]!, m[10]!);
    const hits = [...scores]
      .sort((a, b) => b[1] - a[1])
      .slice(0, Number(m[12]))
      .map(([nid, s]) => ({ nid, s }));
    const rest = cypher.replace(whole, `UNWIND $__hits AS __h MATCH (${n}:${labels}) WHERE id(${n}) = __h.nid WITH ${n}, __h.s AS ${m[13]}`);
    const used = Object.fromEntries(Object.entries(params).filter(([key]) => new RegExp(`\\$${key}\\b`).test(rest)));
    return this.run(rest, { ...used, __hits: hits });
  }

  async queryAsync(cypher: string, params: Row = {}) {
    return this.query(cypher, params);
  }
  begin() {
    this.undo = [];
    this.wrote = false;
  }
  commit() {
    this.undo = undefined;
  }
  rollback() {
    const undo = this.undo ?? [];
    const wrote = this.wrote;
    this.undo = undefined;
    this.wrote = false;
    if (this.handle.broken) return;
    // Something other than a single property was written and can't be taken back: the store no longer matches the log.
    if (wrote) return this.handle.break("a change failed part-way and there are no transactions to undo it");
    try {
      for (const u of undo.reverse()) {
        counts.undone++;
        u();
      }
    } catch (e) {
      this.handle.break(`a write could not be undone: ${(e as Error).message}`);
    }
  }
}

const open = new Map<string, DatabaseHandle>();
export const Database = {
  /**
   * The database for a store folder. In a browser it must have been opened first with
   * prepareStore, because opening OPFS is async and vine opens its store synchronously.
   * In Node (the tests) it is an in-memory database per folder.
   */
  open(dir: string): DatabaseHandle {
    let d = open.get(dir);
    if (!d) open.set(dir, (d = new DatabaseHandle(new RelateDb(), dir)));
    return d;
  },
};

/** Opens the OPFS database a store folder will use (a dedicated worker only). `name` is 1-64 of [A-Za-z0-9_-]. */
export async function prepareStore(dir: string, name: string, wasm?: BufferSource | URL | string): Promise<void> {
  if (open.has(dir)) return;
  await loadRelate(wasm);
  let db: RelateDb;
  try {
    db = await RelateDb.open(`opfs://${name}`);
  } catch (e) {
    // The store's files are there in name only (seen on 1 Dec 2026: the browser had lost every file it
    // held for the page, and what was left could not be sized). Nothing in them is worth keeping: the
    // folder is removed, and vine builds the store again from its change log.
    if (!/storage error/i.test(String((e as Error)?.message ?? e))) throw e;
    counts.discarded++;
    const base = await (await navigator.storage.getDirectory()).getDirectoryHandle("relate", { create: true });
    await base.removeEntry(name, { recursive: true });
    db = await RelateDb.open(`opfs://${name}`);
  }
  open.set(dir, new DatabaseHandle(db, dir, name));
}

/**
 * Replaces a broken store's database with a fresh, empty one, under the connection vine
 * already holds. The caller stops the host first and starts it again after: vine then
 * finds an empty store and rebuilds it from its change log.
 */
export async function reopenStore(dir: string): Promise<void> {
  const h = open.get(dir);
  if (!h) return;
  try {
    h.db.free();
  } catch {
    // already gone
  }
  if (h.opfs) {
    let last: unknown;
    for (let i = 0; i < 10; i++) {
      try {
        h.db = await RelateDb.open(`opfs://${h.opfs}`);
        last = undefined;
        break;
      } catch (e) {
        // the old handles may take a moment to be let go
        last = e;
        await new Promise((r) => setTimeout(r, 100 * (i + 1)));
      }
    }
    if (last) throw new Error(`The store could not be reopened: ${(last as Error).message ?? last}`);
    h.db.reset();
  } else h.db = new RelateDb();
  h.broken = undefined;
  counts.reopened++;
}

/**
 * Removes a store for good: its database is let go and its folder in OPFS deleted. `name` is the
 * one it was opened under (prepareStore). A store that was never opened in this tab is removed too.
 */
export async function removeStore(dir: string, name: string): Promise<void> {
  const h = open.get(dir);
  open.delete(dir);
  try {
    h?.db.free();
  } catch {
    // already gone
  }
  const base = await (await navigator.storage.getDirectory()).getDirectoryHandle("relate", { create: true });
  let last: unknown;
  for (let i = 0; i < 10; i++) {
    try {
      await base.removeEntry(name, { recursive: true });
      return;
    } catch (e) {
      if ((e as Error)?.name === "NotFoundError") return;
      // the database's file handles may take a moment to be let go
      last = e;
      await new Promise((r) => setTimeout(r, 100 * (i + 1)));
    }
  }
  throw new Error(`The store's files could not be removed: ${(last as Error)?.message ?? last}`);
}

/**
 * A statement straight on a store, beside vine's own connection: for the worker to fill in
 * vectors (see embed.ts). One thread runs everything, so it can't cut into a vine statement.
 */
export function onStore(dir: string, cypher: string, params: Row = {}): Row[] {
  const h = open.get(dir);
  if (!h || h.broken) return [];
  const env = JSON.parse(h.db.execute(cypher, JSON.stringify(params)));
  if (env.error) {
    if (STORAGE.test(env.error)) h.break(env.error);
    throw new RelateError(env.error);
  }
  return env.rows;
}

/** Tests: makes the next statement on a store fail as a storage error does. */
export function failNext(dir: string): void {
  const h = open.get(dir);
  if (h) h.failNext = true;
}

let loaded: Promise<unknown> | undefined;
export function loadRelate(wasm?: BufferSource | URL | string): Promise<any> {
  loaded ??= (async () => {
    if (!wasm && typeof process !== "undefined" && process.versions?.node) {
      const { readFileSync } = await import("node:fs");
      const { createRequire } = await import("node:module");
      wasm = readFileSync(createRequire(import.meta.url).resolve("@relate/relate-wasm/relate_bg.wasm"));
    }
    await init({ module_or_path: wasm as never });
    return { Database, RelateError, CypherDate, CypherDateTime, CypherLocalDateTime, CypherFloat, CypherVector };
  })();
  return loaded;
}
