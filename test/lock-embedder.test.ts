// A release that moves the embedder pin publishes packages the lock file
// can't name yet, and `npm ci` then refuses the lock. scripts/lock-embedder.mjs
// adds them afterwards; these are the cases where it must add nothing, and the
// one check on what npm wrote.

import { describe, expect, it } from "vitest";

interface Pin {
  name: string;
  version: string;
}
interface Lock {
  packages?: Record<string, { version?: string; [field: string]: unknown }>;
}
const { unlocked, lockPlan, strayChanges } = (await import("../scripts/lock-embedder.mjs" as string)) as {
  unlocked(pins: Pin[], lock: Lock): Pin[];
  lockPlan(facts: { pins: Pin[]; lock: Lock; onNpm: string[] }): { ok?: string; wait?: string; add?: Pin[] };
  strayChanges(before: Lock, after: Lock): string[];
};

const A = "vine-context-embedder-linux-x64";
const B = "vine-context-embedder-darwin-arm64";
const pins: Pin[] = [{ name: A, version: "0.1.1" }, { name: B, version: "0.1.1" }];
const entry = (version: string) => ({ version, optional: true });
const locked: Lock = { packages: { "": {}, [`node_modules/${A}`]: entry("0.1.1"), [`node_modules/${B}`]: entry("0.1.1"), "node_modules/zod": entry("4.0.0") } };
const bare: Lock = { packages: { "": {}, "node_modules/zod": entry("4.0.0") } };

describe("the embedder packages in the lock file", () => {
  it("are all there: nothing to do", () => {
    expect(lockPlan({ pins, lock: locked, onNpm: [] }).ok).toContain("0.1.1");
    expect(lockPlan({ pins: [], lock: bare, onNpm: [] }).ok).toBeDefined();
  });

  it("are missing when the entry is absent or at another version", () => {
    expect(unlocked(pins, bare)).toEqual(pins);
    expect(unlocked(pins, { packages: { ...locked.packages, [`node_modules/${B}`]: entry("0.1.0") } })).toEqual([pins[1]]);
    expect(unlocked(pins, {})).toEqual(pins);
  });

  it("are not added while npm lacks one of them", () => {
    const plan = lockPlan({ pins, lock: bare, onNpm: [`${A}@0.1.1`] });
    expect(plan.add).toBeUndefined();
    expect(plan.wait).toContain(`${B}@0.1.1`);
    expect(plan.wait).not.toContain(`${A}@0.1.1`);
  });

  it("are added once npm has every missing one", () => {
    expect(lockPlan({ pins, lock: bare, onNpm: [`${A}@0.1.1`, `${B}@0.1.1`] }).add).toEqual(pins);
    // Another version on npm is not this one.
    expect(lockPlan({ pins, lock: bare, onNpm: [`${A}@0.1.0`, `${B}@0.1.1`] }).wait).toBeDefined();
  });
});

describe("what npm wrote", () => {
  it("is accepted when only embedder entries were added or moved", () => {
    expect(strayChanges(bare, locked)).toEqual([]);
    expect(strayChanges({ packages: { ...locked.packages, [`node_modules/${A}`]: entry("0.1.0") } }, locked)).toEqual([]);
  });

  it("is refused when any other entry was added, removed or changed", () => {
    expect(strayChanges(bare, { packages: { ...locked.packages, "node_modules/zod": entry("4.0.1") } })).toEqual(["node_modules/zod"]);
    expect(strayChanges(bare, { packages: { ...locked.packages, "node_modules/left-pad": entry("1.0.0") } })).toEqual(["node_modules/left-pad"]);
    expect(strayChanges(locked, { packages: { "": {}, [`node_modules/${A}`]: entry("0.1.1"), [`node_modules/${B}`]: entry("0.1.1") } })).toEqual(["node_modules/zod"]);
    // An embedder package nested under another package is not one of ours.
    expect(strayChanges(bare, { packages: { ...bare.packages, [`node_modules/zod/node_modules/${A}`]: entry("0.1.1") } })).toEqual([`node_modules/zod/node_modules/${A}`]);
  });
});
