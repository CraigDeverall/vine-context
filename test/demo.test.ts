// `vine demo`: four members in one process, joined with real codes, playing
// the example story through their own hosts and syncing over WebRTC. One of
// them goes offline part way through, writes to his own copy, and catches up.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { startDemo, type Demo, type Member } from "../src/demo/live.js";
import { CREATOR, GRAPH_NAME, NAMES, STEPS, STORY_CREATED, STORY_JOINED, storyTime } from "../src/demo/scenario.js";
import { tempDir } from "./helpers.js";

type Row = Record<string, any>;
let demo: Demo | undefined;
afterAll(async () => demo?.stop());

const texts = async (m: Member) => ((await m.call<Row[]>("beliefs", {})) as Row[]).map((r) => r.text).sort();

describe("vine demo", () => {
  it("joins four members, plays the story with one of them offline for part of it, and every copy ends the same", async () => {
    const lines: string[] = [];
    demo = await startDemo({ paceMs: 0, holdMs: 150, tmp: tempDir(), narrate: (l: string) => lines.push(l) });
    const all = NAMES.map((n) => demo!.members[n]);

    // Linked before the story: each sees the other three online.
    for (const m of all) expect(m.host.status().links.filter((l) => l.state === "active")).toHaveLength(3);
    expect(lines.some((l) => l.includes("Craigslist joins with a code"))).toBe(true);

    await demo.story;

    // The same beliefs everywhere, and the story's ending: each replaced or withdrawn claim gone from the current view.
    const a = await texts(all[0]!);
    for (const m of all) expect(await texts(m)).toEqual(a);
    expect(a.some((t) => t.startsWith("Every member keeps a full copy of the graph"))).toBe(true);
    expect(a.some((t) => t.startsWith("One machine hosts the graph"))).toBe(false);
    expect(a.some((t) => t.startsWith("The semantic embedder is the default"))).toBe(true);
    expect(a.some((t) => t.includes("hash-256 stays the default"))).toBe(false);
    expect(a.some((t) => t.startsWith("A team can install its own model pack"))).toBe(false);
    expect(a.some((t) => t.includes("a payment failed"))).toBe(false);

    for (const m of all) {
      // One conflict settled (why CI was blocked), one left open (the judging weights).
      const conflicts = (await m.call<Row[]>("conflicts", {})) as Row[];
      expect(conflicts).toHaveLength(1);
      expect(JSON.stringify(conflicts)).toContain("weighted equally");
      // The last decision rests on evidence three steps deep: one claim replaced since, one contested.
      const decision = ((await m.call<Row[]>("beliefs", {})) as Row[]).find((c) => c.text.startsWith("The example story is this one"))!;
      const basis = (await m.call<Row[]>("basis", { id: decision.id })) as Row[];
      expect(basis.map((e) => e.steps)).toEqual([1, 1, 2, 2, 2, 3]);
      expect(basis.filter((e) => !e.current).map((e) => [e.steps, e.withdrawn, e.replaced_by.length])).toEqual([[2, false, 1]]);
      expect(basis.filter((e) => e.contradicted_by.length).map((e) => e.steps)).toEqual([1]);
      // `review` finds the same decision without being pointed at it, by those two weak links.
      const review = (await m.call<Row>("review", {})) as Row;
      expect(review.shaky.find((c: Row) => c.id === decision.id)).toMatchObject({ weak_links: 2 });
      expect(review.shaky.find((c: Row) => c.id === decision.id).weak.map((w: Row) => w.why).sort()).toEqual(["contradicted", "replaced"]);
      // And `impact`, from the replaced claim forward, reaches the decision in the steps `basis` counted back.
      const replaced = basis.find((e) => !e.current)!;
      expect(((await m.call<Row[]>("impact", { id: replaced.id })) as Row[]).find((d) => d.id === decision.id)).toMatchObject({ steps: 2, current: true });
      // Three questions still open; the one Craig asked while offline reached everyone and was answered.
      const open = ((await m.call<Row[]>("open_questions", {})) as Row[]).map((q) => q.text).sort();
      expect(open).toHaveLength(3);
      expect(open.some((t) => t.startsWith("Who records the two-minute demo video"))).toBe(true);
      expect(open.some((t) => t.startsWith("Why did CI never start"))).toBe(false);
      expect(await m.call<Row[]>("beliefs", {})).toHaveLength(a.length);
    }

    // Every change is dated when it happened in the story, 15 to 25 Nov 2026, on every copy: none carries the time of the replay,
    // and no copy refused one for being dated in the past.
    const logs = all.map((m) => readFileSync(join(m.dataDir, "hosts", GRAPH_NAME, "changes.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Row));
    for (const log of logs) {
      expect(log.map((c) => c.id).sort()).toEqual(logs[0]!.map((c) => c.id).sort());
      const times = log.map((c) => c.at as string).sort();
      expect(times[0]).toBe(STORY_CREATED);
      expect(times.at(-1)).toBe(storyTime(STEPS.at(-1)!));
      expect(new Set(log.filter((c) => c.kind === "add_member").map((c) => c.at))).toEqual(new Set([STORY_JOINED]));
    }
    // So the explorer's time slider replays days, on a copy that got the changes from the others:
    // on 16 Nov one machine still hosted the graph, and by the end that claim had been replaced.
    const peer = demo.members.Craiginator;
    const standing = async (at?: string) => ((await peer.local.request<Row>("snapshot", at ? { at } : {})).nodes as Row[]).filter((n) => !n.ended).map((n) => String(n.title));
    const early = await standing("2026-11-16T00:00:00.000Z");
    expect(early.some((t) => t.startsWith("One machine hosts the graph"))).toBe(true);
    expect(early.some((t) => t.startsWith("Every member keeps a full copy"))).toBe(false);
    expect(early.length).toBeLessThan((await standing()).length);
    // The story over, the hosts are back on the machine's clock.
    const after = await demo.members[CREATOR].call<Row>("add_claim", { text: "Written after the story" });
    expect(Math.abs(parseInt(String(after.change).replace(/-/g, "").slice(0, 12), 16) - Date.now())).toBeLessThan(60_000);

    // Every step was narrated; Craig went offline and came back to news of what the others' writes meant for him.
    expect(lines.filter((l) => new RegExp(`^\\d+/${STEPS.length} `).test(l))).toHaveLength(STEPS.length);
    expect(lines.some((l) => l.includes(`${CREATOR} is offline: 3 machines are still linked`))).toBe(true);
    expect(lines.some((l) => l.includes(`${CREATOR} is back and caught up`))).toBe(true);
    expect(lines.some((l) => l.includes(`${CREATOR}'s agent is told`))).toBe(true);
    expect(lines.some((l) => l.includes("reached Craiginator"))).toBe(true);
  }, 180_000);
});
