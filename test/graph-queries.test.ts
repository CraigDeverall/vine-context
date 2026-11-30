import { describe, expect, it } from "vitest";
import { ToolError } from "../src/core/graph.js";
import { act, alice, bob, openGraph, pause, reader } from "./helpers.js";

type Row = Record<string, any>;
const ids = (rows: unknown) => (rows as Row[]).map((r) => r.id);

/** A venue decision: alice decides, bob supplies the evidence. */
async function venue() {
  const g = await openGraph();
  const q = (await act(g, "ask_question", { text: "Where do we hold the offsite?" }, alice)) as Row;
  const decision = (await act(g, "add_claim", { text: "We book the Orangery", answers: [q.id] }, alice)) as Row;
  const fits = (await act(g, "add_claim", { text: "The Orangery fits the budget", supports: [decision.id] }, bob)) as Row;
  const quote = (await act(g, "add_claim", { text: "The Orangery quoted 1,800", supports: [fits.id] }, bob)) as Row;
  const near = (await act(g, "add_claim", { text: "The Orangery is ten minutes from the station", supports: [decision.id] }, alice)) as Row;
  const lunch = (await act(g, "add_claim", { text: "Lunch is at noon" }, alice)) as Row;
  return { g, q, decision, fits, quote, near, lunch };
}

describe("graph queries", () => {
  it("impact follows support forward from a claim", async () => {
    const { g, q, decision, fits, quote, near } = await venue();
    let rows = (await act(g, "impact", { id: quote.id }, reader)) as Row[];
    expect(rows.map((r) => [r.id, r.steps, r.current])).toEqual([[fits.id, 1, true], [decision.id, 2, true]]);
    // The quote is the only support of "fits"; the decision has the station claim as well.
    expect(rows[0]).toMatchObject({ other_support: [], answers: [] });
    expect(rows[1]!.other_support.sort()).toEqual([fits.id, near.id].sort());
    expect(rows[1]!.answers).toEqual([q.id]);
    expect(ids(await act(g, "impact", { id: quote.id, depth: 1 }, reader))).toEqual([fits.id]);
    expect(await act(g, "impact", { id: decision.id }, reader)).toEqual([]);
    await expect(act(g, "impact", { id: "c_missing" }, reader)).rejects.toThrow(ToolError);
  });

  it("what_if tries a withdrawal and leaves the graph as it was", async () => {
    const { g, q, decision, fits, quote, near } = await venue();
    const dearer = (await act(g, "add_claim", { text: "The Orangery now quotes 2,600", replaces: [quote.id], supports: [fits.id] }, bob)) as Row;
    const doubt = (await act(g, "add_claim", { text: "The Orangery is two hours from the station", contradicts: [near.id] }, bob)) as Row;
    const before = await act(g, "beliefs", {}, reader);

    // Withdrawing the newer quote would bring the old one back, and leave "fits" resting on it.
    let r = (await act(g, "what_if", { id: dearer.id }, reader)) as Row;
    expect(ids(r.current_again)).toEqual([quote.id]);
    expect(r.loses_support.map((d: Row) => [d.id, d.steps, d.support_left])).toEqual([[fits.id, 1, [quote.id]], [decision.id, 2, expect.arrayContaining([fits.id, near.id])]]);
    expect(r.reopened_questions).toEqual([]);
    expect(r.conflicts_settled).toEqual([]);

    // Withdrawing the decision would reopen its question.
    r = (await act(g, "what_if", { id: decision.id }, reader)) as Row;
    expect(ids(r.reopened_questions)).toEqual([q.id]);
    expect(r.loses_support).toEqual([]);

    // Withdrawing one side of a conflict would settle it.
    r = (await act(g, "what_if", { id: doubt.id }, reader)) as Row;
    expect(ids(r.conflicts_settled)).toEqual([near.id]);

    // Nothing was changed.
    expect(await act(g, "beliefs", {}, reader)).toEqual(before);
    expect(await act(g, "open_questions", {}, reader)).toEqual([]);
    expect(((await act(g, "conflicts", {}, reader)) as Row[]).length).toBe(1);
    await expect(act(g, "what_if", { id: quote.id }, reader)).rejects.toThrow(/not current/);
  });

  it("review lists shaky claims, reopened questions, assumptions and single-source claims", async () => {
    const { g, q, decision, fits, quote, near, lunch } = await venue();
    let r = (await act(g, "review", {}, reader)) as Row;
    expect(r.shaky).toEqual([]);
    expect(r.reopened).toEqual([]);
    // Nothing supports the quote or the station claim; two claims rest on the quote, one on the station claim.
    expect(r.assumptions.map((a: Row) => [a.id, a.rests_on_it])).toEqual([[quote.id, 2], [near.id, 1]]);
    expect(ids(r.assumptions)).not.toContain(lunch.id);
    // "fits" rests only on bob's own evidence; the decision has evidence from bob and alice.
    expect(r.single_source).toEqual([expect.objectContaining({ id: fits.id, only_source: "bob", evidence: 1, own_evidence: true })]);
    await pause();
    const before = new Date().toISOString();
    await pause();

    const dearer = (await act(g, "add_claim", { text: "The Orangery now quotes 2,600", replaces: [quote.id] }, bob)) as Row;
    const doubt = (await act(g, "add_claim", { text: "The Orangery is two hours from the station", contradicts: [near.id] }, bob)) as Row;
    r = (await act(g, "review", {}, reader)) as Row;
    // The decision rests on a replaced claim and a contradicted one; "fits" on the replaced one.
    expect(r.shaky.map((c: Row) => [c.id, c.weak_links])).toEqual([[decision.id, 2], [fits.id, 1]]);
    expect(r.shaky[0].weak).toEqual(expect.arrayContaining([{ id: quote.id, text: quote.text ?? "The Orangery quoted 1,800", why: "replaced" }, { id: near.id, text: "The Orangery is ten minutes from the station", why: "contradicted" }]));
    expect(dearer.id && doubt.id).toBeTruthy();

    // The decision is replaced by a claim that answers nothing: its question is open again.
    await act(g, "add_claim", { text: "We are still choosing a venue", replaces: [decision.id] }, alice);
    r = (await act(g, "review", {}, reader)) as Row;
    expect(r.reopened).toEqual([expect.objectContaining({ id: q.id, answers_lost: [expect.objectContaining({ id: decision.id, why: "replaced" })] })]);
    // As of the earlier moment, none of that had happened.
    r = (await act(g, "review", { at: before }, reader)) as Row;
    expect([r.shaky, r.reopened]).toEqual([[], []]);
  });

  it("review stays quick with a few hundred claims", async () => {
    const g = await openGraph();
    let prev: string | undefined;
    for (let i = 0; i < 300; i++) {
      const r = (await act(g, "add_claim", { text: `Claim ${i}: the value on day ${i} was ${(i * 7) % 101}.`, ...(prev && i % 3 ? { supports: [prev] } : {}) }, alice)) as Row;
      prev = r.id;
    }
    // One claim in the middle of a chain is contradicted: what rests on it is shaky.
    const mid = ((await act(g, "beliefs", { limit: 200 }, reader)) as Row[]).find((c) => c.supports.length)!;
    await act(g, "add_claim", { text: "That value was misread.", contradicts: [mid.id] }, bob);
    const t0 = performance.now();
    const r = (await act(g, "review", {}, reader)) as Row;
    // It took 17 seconds when "contradicted" was asked of each row; allow plenty for a slow machine.
    expect(performance.now() - t0).toBeLessThan(5000);
    // Every claim listed rests on the contradicted one, and the claim it supports directly is among them.
    expect(ids(r.shaky)).toContain(mid.supports[0]);
    for (const c of r.shaky) expect(c.weak).toEqual([expect.objectContaining({ id: mid.id, why: "contradicted" })]);
    expect(r.assumptions).toHaveLength(20);
  }, 60_000);

  it("belief_diff compares two moments", async () => {
    const { g, q, decision, quote, lunch } = await venue();
    await pause();
    const monday = new Date().toISOString();
    await pause();
    const dearer = (await act(g, "add_claim", { text: "The Orangery now quotes 2,600", replaces: [quote.id] }, bob)) as Row;
    await act(g, "withdraw", { id: lunch.id, reason: "wrong day" }, alice);
    const q2 = (await act(g, "ask_question", { text: "Who signs the contract?" }, bob)) as Row;
    const undecided = (await act(g, "add_claim", { text: "We are still choosing a venue", replaces: [decision.id] }, alice)) as Row;

    const d = (await act(g, "belief_diff", { from: monday }, reader)) as Row;
    expect(d.now_believed.map((c: Row) => [c.id, c.replaces])).toEqual([[undecided.id, [decision.id]], [dearer.id, [quote.id]]]);
    expect(d.no_longer_believed.map((c: Row) => [c.id, c.withdrawn, c.replaced_by]).sort()).toEqual(
      [[decision.id, false, [undecided.id]], [quote.id, false, [dearer.id]], [lunch.id, true, []]].sort(),
    );
    expect(d.questions_opened.map((x: Row) => [x.id, x.reopened]).sort()).toEqual([[q.id, true], [q2.id, false]].sort());
    expect(d.questions_closed).toEqual([]);

    // Answer the new question: between then and now it closed.
    await pause();
    const tuesday = new Date().toISOString();
    await pause();
    const signer = (await act(g, "add_claim", { text: "Bob signs the contract", answers: [q2.id] }, bob)) as Row;
    const d2 = (await act(g, "belief_diff", { from: tuesday }, reader)) as Row;
    expect(d2.questions_closed).toEqual([expect.objectContaining({ id: q2.id, withdrawn: false, answered_by: [signer.id] })]);
    expect(ids(d2.now_believed)).toEqual([signer.id]);
    // A window that ends before the changes sees none of them.
    const d0 = (await act(g, "belief_diff", { from: monday, to: monday }, reader)) as Row;
    expect([d0.now_believed, d0.no_longer_believed, d0.questions_opened, d0.questions_closed]).toEqual([[], [], [], []]);
    await expect(act(g, "belief_diff", { from: tuesday, to: monday }, reader)).rejects.toThrow(/from is after to/);
  });

  it("connection finds the shortest chain of links between two items", async () => {
    const { g, q, decision, fits, quote, lunch } = await venue();
    const c = (await act(g, "connection", { from: quote.id, to: q.id }, reader)) as Row;
    expect(c).toMatchObject({ connected: true, steps: 3 });
    expect(ids(c.items)).toEqual([quote.id, fits.id, decision.id, q.id]);
    expect(c.items[3]).toMatchObject({ kind: "question" });
    expect(c.links.map((l: Row) => [l.from, l.type, l.to])).toEqual([[quote.id, "SUPPORTS", fits.id], [fits.id, "SUPPORTS", decision.id], [decision.id, "ANSWERS", q.id]]);
    expect(c.links[0]).toMatchObject({ recorded_by: "bob" });
    // Against the direction of the links, too.
    expect(ids(((await act(g, "connection", { from: q.id, to: quote.id }, reader)) as Row).items)).toEqual([q.id, decision.id, fits.id, quote.id]);
    expect(await act(g, "connection", { from: quote.id, to: lunch.id }, reader)).toMatchObject({ connected: false });
    await expect(act(g, "connection", { from: quote.id, to: "c_missing" }, reader)).rejects.toThrow(ToolError);
  });

  it("corrections rolls links up to the members at each end", async () => {
    const { g, quote, near } = await venue();
    await act(g, "add_claim", { text: "The Orangery now quotes 2,600", replaces: [quote.id] }, bob);
    await act(g, "add_claim", { text: "The Orangery is two hours from the station", contradicts: [near.id] }, bob);
    const rows = (await act(g, "corrections", {}, reader)) as Row[];
    expect(rows).toEqual(
      expect.arrayContaining([
        { member: "bob", other: "alice", replaced: 0, contradicted: 1, answered: 0, links: 1 },
        { member: "bob", other: "bob", replaced: 1, contradicted: 0, answered: 0, links: 1 },
        { member: "alice", other: "alice", replaced: 0, contradicted: 0, answered: 1, links: 1 },
      ]),
    );
    expect(rows).toHaveLength(3);
  });
});
