// @relate/relate-wasm behind the shape of the native @relate/relate
// module that src/core/graph.ts uses. The bundler points src/core/relate.ts here,
// and test/ runs vine's model tests on it (vitest.config.ts).
//
// What differs, and what this does about it:
//   - One class (RelateDb), `execute` returns a JSON envelope; errors are in the
//     envelope, not thrown. Here: wrapped as Database/Connection, errors thrown.
//   - No transactions at all (BEGIN does not parse). Here: begin/commit do nothing;
//     rollback puts back the property writes seen since begin (enough for `what_if`).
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

export const counts = { statements: 0, fused: 0, undone: 0 };

class Connection {
  private undo: (() => void)[] | undefined;
  constructor(private db: RelateDb) {}

  private run(cypher: string, params: Row = {}): { rows: Row[] } {
    counts.statements++;
    const env = JSON.parse(this.db.execute(cypher, JSON.stringify(params)));
    if (env.error) throw new RelateError(env.error);
    return { rows: env.rows };
  }

  query(cypher: string, params: Row = {}): { rows: Row[] } {
    const m = COMBINE.exec(cypher);
    if (m) return this.fused(cypher, params, m);
    // Inside a "transaction": remember a property's old value, to put back on rollback.
    const s = this.undo && SET_PROP.exec(cypher);
    if (s) {
      const label = s[2] ?? "";
      const prop = s[4]!;
      const id = params[s[3]!.slice(1)];
      const before = this.run(`MATCH (n${label} {id: $id}) RETURN n.${prop} AS v`, { id }).rows;
      if (before.length) {
        const v = before[0]!.v;
        const value = typeof v === "string" && ISO_MOMENT.test(v) ? "datetime($v)" : "$v";
        this.undo!.push(() => void this.run(`MATCH (n${label} {id: $id}) SET n.${prop} = ${value}`, { id, v }));
      }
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
  }
  commit() {
    this.undo = undefined;
  }
  rollback() {
    const undo = this.undo ?? [];
    this.undo = undefined;
    for (const u of undo.reverse()) {
      counts.undone++;
      u();
    }
  }
}

class DatabaseHandle {
  constructor(private db: RelateDb) {}
  connect() {
    return new Connection(this.db);
  }
  checkpoint() {}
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
    if (!d) open.set(dir, (d = new DatabaseHandle(new RelateDb())));
    return d;
  },
};

/** Opens the OPFS database a store folder will use (a dedicated worker only). `name` is 1-64 of [A-Za-z0-9_-]. */
export async function prepareStore(dir: string, name: string, wasm?: BufferSource | URL | string): Promise<void> {
  if (open.has(dir)) return;
  await loadRelate(wasm);
  open.set(dir, new DatabaseHandle(await RelateDb.open(`opfs://${name}`)));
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
