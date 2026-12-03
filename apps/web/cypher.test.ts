// The Cypher a context is written out as for Neo4j Browser (app/cypher.ts).
import { expect, test } from "vitest";
import { toCypher } from "./app/cypher.js";

const snap = {
  graph: "allotment",
  at: "2026-12-04T00:00:00.000Z",
  schema: { nodes: [{ label: "Claim", key: "id" }, { label: "Question", key: "id" }, { label: "Note", key: null }] },
  nodes: [
    { id: "Claim:c_1", key: "c_1", label: "Claim", props: { id: "c_1", text: 'Water is "on" from\nApril', recorded_at: "2026-11-20T08:00:00.000Z", about_from: "2026-04-01", ended_at: null, embedding: [0.1, 0.2], tags: ["water", "dates"], score: 0.5, current: true } },
    { id: "Question:q_1", key: "q_1", label: "Question", props: { id: "q_1", text: "When does the water go on?" } },
    { id: "Note:x", key: "x", label: "Note", props: {} },
  ],
  edges: [
    { type: "ANSWERS", source: "Claim:c_1", target: "Question:q_1", props: { recorded_at: "2026-11-20T08:00:00.000Z", "odd name": 1 } },
    { type: "SUPPORTS", source: "Claim:c_1", target: "Claim:gone", props: {} },
  ],
  truncated: false,
};

test("writes each item once by its key, with dates as dates and no search vectors", () => {
  const r = toCypher(snap);
  expect(r).toMatchObject({ nodes: 2, links: 1, truncated: false });
  expect(r.cypher).toContain('MERGE (n0:Claim {id: "c_1"}) SET n0 += {text: "Water is \\"on\\" from\\nApril", recorded_at: datetime("2026-11-20T08:00:00.000Z"), about_from: date("2026-04-01"), tags: ["water", "dates"], score: 0.5, current: true}');
  expect(r.cypher).toContain('MERGE (n1:Question {id: "q_1"}) SET n1 += {text: "When does the water go on?"}');
  expect(r.cypher).not.toContain("embedding");
  expect(r.cypher).not.toContain("ended_at");
  expect(r.cypher).not.toContain("Note");
});

test("links only items that were written, and is one statement that returns what it made", () => {
  const { cypher } = toCypher(snap);
  expect(cypher).toContain('MERGE (n0)-[r0:ANSWERS]->(n1) SET r0 += {recorded_at: datetime("2026-11-20T08:00:00.000Z"), `odd name`: 1}');
  expect(cypher).not.toContain("SUPPORTS");
  expect(cypher).not.toContain(";");
  expect(cypher.trimEnd().endsWith("RETURN *")).toBe(true);
});

test("an empty context writes nothing to run", () => {
  expect(toCypher({ graph: "new", nodes: [], edges: [], schema: { nodes: [] } })).toMatchObject({ nodes: 0, links: 0 });
});
