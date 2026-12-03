// A context's graph as one Cypher statement, for looking at it in Neo4j
// Browser. The context lives in this tab (Relate's WebAssembly build, on the
// browser's own storage), where nothing can reach it over Bolt; so its items
// and links are written out as Cypher, and the person runs that in a database
// Neo4j Browser is connected to.
//
// One statement, so it runs whether or not the editor takes several at once.
// It uses MERGE on each item's key, so running it twice changes nothing, and
// it ends by returning what it made, which is what Neo4j Browser draws.
import type { Row } from "./vine.js";

/** Left out: the search vectors, which are long and mean nothing to look at. */
const SKIP = new Set(["embedding"]);
const MOMENT = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/;
const DAY = /^\d{4}-\d\d-\d\d$/;

/** A name as Cypher takes it: plain where it can be, in backticks otherwise. */
const name = (s: string) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(s) ? s : `\`${s.replace(/`/g, "``")}\``);

/** A value as a Cypher literal, or nothing for one Cypher can't hold as a property. */
function literal(v: unknown): string | undefined {
  if (v === null || v === undefined) return undefined;
  if (typeof v === "string") return MOMENT.test(v) ? `datetime(${JSON.stringify(v)})` : DAY.test(v) ? `date(${JSON.stringify(v)})` : JSON.stringify(v);
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : undefined;
  if (typeof v === "boolean") return String(v);
  if (Array.isArray(v)) {
    const items = v.map(literal);
    // A list property holds one kind of plain value; anything else is kept as its JSON.
    return items.every((x) => x !== undefined) && v.every((x) => typeof x === typeof v[0] && typeof x !== "object") ? `[${items.join(", ")}]` : JSON.stringify(JSON.stringify(v));
  }
  return JSON.stringify(JSON.stringify(v));
}

function props(p: Row, without: string[] = []): string {
  const parts = Object.entries(p ?? {})
    .filter(([k]) => !SKIP.has(k) && !without.includes(k))
    .map(([k, v]) => [name(k), literal(v)] as const)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}: ${v}`);
  return `{${parts.join(", ")}}`;
}

export interface CypherExport {
  cypher: string;
  nodes: number;
  links: number;
  /** The context holds more items than were written out. */
  truncated: boolean;
}

/** The Cypher that makes a snapshot's items and links (see Graph.snapshot in src/core/graph.ts). */
export function toCypher(snap: Row): CypherExport {
  const keyOf = new Map<string, string>(((snap.schema?.nodes ?? []) as Row[]).filter((n) => n.key).map((n) => [String(n.label), String(n.key)]));
  const nodes = ((snap.nodes ?? []) as Row[]).filter((n) => keyOf.has(String(n.label)));
  const vars = new Map<string, string>(nodes.map((n, i) => [String(n.id), `n${i}`]));
  const links = ((snap.edges ?? []) as Row[]).filter((e) => vars.has(String(e.source)) && vars.has(String(e.target)));
  const lines = [`// ${String(snap.graph ?? "A context")} from Vine Context, as it stood at ${String(snap.at ?? "")}: ${nodes.length} items and ${links.length} links.`, "// Run it in a database you can write to. Running it again changes nothing."];
  for (const n of nodes) {
    const key = keyOf.get(String(n.label))!;
    const v = vars.get(String(n.id))!;
    lines.push(`MERGE (${v}:${name(String(n.label))} {${name(key)}: ${JSON.stringify(String(n.key))}}) SET ${v} += ${props(n.props, [key])}`);
  }
  links.forEach((e, i) => lines.push(`MERGE (${vars.get(String(e.source))})-[r${i}:${name(String(e.type))}]->(${vars.get(String(e.target))}) SET r${i} += ${props(e.props)}`));
  if (nodes.length) lines.push("RETURN *");
  return { cypher: lines.join("\n"), nodes: nodes.length, links: links.length, truncated: Boolean(snap.truncated) };
}
