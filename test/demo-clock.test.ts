// The demo clock: `vine demo` dates each change when it happened in the story.
// A host takes a clock only as an option given in code, so no command, tool
// argument, socket request or environment variable can backdate a change.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { wellFormed, type Change } from "../src/core/changes.js";
import { packageRoot } from "../src/core/package-root.js";
import { StoryClock } from "../src/demo/scenario.js";
import { LocalHost } from "../src/host/client.js";
import { Host, type HostOptions } from "../src/host/host.js";
import { tempDir } from "./helpers.js";

type Row = Record<string, any>;
const running: { host: Host; local: LocalHost }[] = [];
afterAll(() => running.forEach((r) => (r.local.close(), r.host.stop())));

async function start(extra: Partial<HostOptions> = {}) {
  const dataDir = tempDir();
  const host = await Host.start({ dataDir, graph: "clock", user: "Ada", holdMs: 50, ...extra });
  const local = await LocalHost.connect(host.socket);
  running.push({ host, local });
  const changes = async (): Promise<Change[]> => {
    await local.request("sync"); // releases held writes into the log
    return readFileSync(join(dataDir, "hosts", "clock", "changes.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  };
  return { host, local, changes, call: <T = Row>(tool: string, args: Row = {}) => local.request<T>("call", { tool, args }) };
}

/** The time a version 7 UUID was made at. */
const idTime = (id: string) => parseInt(id.replace(/-/g, "").slice(0, 12), 16);
const titles = (s: Row) => (s.nodes as Row[]).filter((n) => !n.ended).map((n) => n.title).sort();

describe("the story clock", () => {
  it("reads the time it was set to, and the machine's clock once released", () => {
    const c = new StoryClock();
    expect(Math.abs(c.now() - Date.now())).toBeLessThan(1000);
    c.set("2026-11-15T08:30:00.000Z");
    expect(c.now()).toBe(Date.parse("2026-11-15T08:30:00.000Z"));
    expect(() => c.set("yesterday")).toThrow();
    c.release();
    expect(Math.abs(c.now() - Date.now())).toBeLessThan(1000);
  });

  it("dates a host's changes and their ids, signed as usual, and reads as of those times follow", async () => {
    const clock = new StoryClock();
    clock.set("2026-11-15T08:30:00.000Z");
    const h = await start({ clock: clock.now });
    clock.set("2026-11-15T09:00:00.000Z");
    const first = await h.call("add_claim", { text: "The deadline is 11 Dec" });
    clock.set("2026-11-20T10:00:00.000Z");
    await h.call("add_claim", { text: "Entries need the relate topic" });
    clock.set("2026-11-22T10:00:00.000Z");
    await h.call("withdraw", { id: first.id, reason: "The date moved" });
    clock.release();
    await h.call("add_claim", { text: "Written after the story" });

    const all = await h.changes();
    expect(all.map((c) => c.kind)).toEqual(["create", "claim", "claim", "withdraw", "claim"]);
    expect(all.slice(0, 4).map((c) => c.at)).toEqual(["2026-11-15T08:30:00.000Z", "2026-11-15T09:00:00.000Z", "2026-11-20T10:00:00.000Z", "2026-11-22T10:00:00.000Z"]);
    // Ids are made from the same reading of the clock, and every change still verifies.
    for (const c of all) expect(idTime(c.id)).toBe(Date.parse(c.at));
    for (const c of all) expect(wellFormed(c)).toBe(true);
    // Released, the host is back on the machine's clock.
    expect(Math.abs(Date.parse(all[4]!.at) - Date.now())).toBeLessThan(60_000);

    // The graph as it stood: before anything, after the first claim, after the second, after the first was withdrawn.
    const asOf = async (at: string) => titles(await h.local.request<Row>("snapshot", { at }));
    expect(await asOf("2026-11-15T08:45:00.000Z")).toEqual([]);
    expect(await asOf("2026-11-16T00:00:00.000Z")).toEqual(["The deadline is 11 Dec"]);
    expect(await asOf("2026-11-21T00:00:00.000Z")).toEqual(["Entries need the relate topic", "The deadline is 11 Dec"]);
    expect(await asOf("2026-11-23T00:00:00.000Z")).toEqual(["Entries need the relate topic"]);
  });
});

describe("a host without a clock", () => {
  it("dates changes by the machine's clock, whatever the tool arguments, the request or the environment say", async () => {
    const past = "2026-11-15T09:00:00.000Z";
    const env = { VINE_CLOCK: past, VINE_NOW: past, VINE_DEMO_CLOCK: past, VINE_AT: past, VINE_TIME: past };
    Object.assign(process.env, env);
    try {
      const h = await start();
      const before = Date.now();
      await h.call("add_claim", { text: "A plain claim" });
      // Time-like arguments a tool doesn't have are refused or ignored: either way nothing is backdated.
      for (const extra of [{ at: past }, { now: past }, { clock: past }, { recorded_at: past }, { when: past }])
        await h.call("add_claim", { text: `A claim with ${Object.keys(extra)[0]}`, ...extra }).catch(() => undefined);
      // Nor does the request around the tool call carry a time.
      await h.local.request("call", { tool: "add_claim", args: { text: "A claim in a dated request" }, at: past, now: past, clock: past }).catch(() => undefined);
      const all = await h.changes();
      expect(all.length).toBeGreaterThanOrEqual(2);
      for (const c of all) {
        expect(Date.parse(c.at)).toBeGreaterThanOrEqual(before - 60_000);
        expect(Date.parse(c.at)).toBeLessThanOrEqual(Date.now());
        expect(Math.abs(idTime(c.id) - Date.parse(c.at))).toBeLessThan(60_000);
      }
    } finally {
      for (const k of Object.keys(env)) delete process.env[k];
    }
  });

  it("is what every command starts: only the demo gives a host a clock", () => {
    const src = join(packageRoot(), "src");
    const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : /\.tsx?$/.test(f) ? [join(dir, f)] : []));
    const mentions = files(src)
      .filter((f) => /\bclock\b|StoryClock/.test(readFileSync(f, "utf8")))
      .map((f) => f.slice(src.length + 1).replace(/\\/g, "/"))
      .sort();
    // The host reads the option; the demo's scenario defines the clock and its live show passes it. Nothing else may.
    expect(mentions).toEqual(["demo/live.ts", "demo/scenario.ts", "host/host.ts"]);
    // The host takes it from its options alone: not from the environment, and not from a request.
    const host = readFileSync(join(src, "host", "host.ts"), "utf8");
    expect(host.match(/\bclock\?/g)).toHaveLength(2); // the option's declaration and its one use
    expect(host).toContain("this.o.clock?.() ?? Date.now()");
  });
});
