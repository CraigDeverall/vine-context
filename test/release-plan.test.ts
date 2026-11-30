// The release workflow publishes to npm and tags main, neither of which can be
// taken back cleanly. scripts/release-plan.mjs decides whether a commit may be
// released; these are the cases it must stop, and the two it lets through.

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "..");

interface Facts {
  version: string;
  notes: string;
  head: string;
  tagCommit?: string;
  published?: { gitHead?: string };
  latest?: string;
}
interface Pin {
  name: string;
  version: string;
}
const { changelogSection, compareReleases, releasePlan, releaseDue, embedderPins, embedderPlan } = (await import("../scripts/release-plan.mjs" as string)) as {
  changelogSection(changelog: string, version: string): string;
  compareReleases(a: string, b: string): number;
  releasePlan(facts: Facts): { publish?: boolean; stop?: string };
  releaseDue(facts: { tagCommit?: string; published?: { gitHead?: string } }): boolean;
  embedderPins(pkg: unknown): Pin[];
  embedderPlan(pins: Pin[], registry: Record<string, { versions?: string[]; latest?: string }>): { missing?: Pin[]; stop?: string };
};

const HEAD = "a".repeat(40);
const OTHER = "b".repeat(40);
const facts = (over: Partial<Facts> = {}): Facts => ({ version: "1.2.3", notes: "### A change", head: HEAD, latest: "1.2.2", ...over });

describe("the release notes", () => {
  const changelog = "# Changelog\n\n## 1.2.3 (2026-01-02)\n\n### New\n\nA thing.\n\n## 1.2.2 (2026-01-01)\n\n### Old\n\nAnother.\n";

  it("are the version's changelog section, without its heading", () => {
    expect(changelogSection(changelog, "1.2.3")).toBe("### New\n\nA thing.");
    expect(changelogSection(changelog, "1.2.2")).toBe("### Old\n\nAnother.");
  });

  it("are empty for a version the changelog doesn't have, or has only as part of another", () => {
    expect(changelogSection(changelog, "1.2.4")).toBe("");
    expect(changelogSection(changelog, "1.2")).toBe("");
    expect(changelogSection(changelog, "2.3")).toBe("");
  });

  it("exist for the version package.json carries", () => {
    const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    expect(changelogSection(readFileSync(join(root, "CHANGELOG.md"), "utf8"), version)).not.toBe("");
  });
});

describe("the release plan", () => {
  it("compares versions by number, not by text", () => {
    expect(compareReleases("0.10.0", "0.9.9")).toBeGreaterThan(0);
    expect(compareReleases("1.2.3", "1.2.3")).toBe(0);
    expect(compareReleases("1.2.3", "1.3.0")).toBeLessThan(0);
  });

  it("publishes a version newer than npm's latest that has no tag", () => {
    expect(releasePlan(facts())).toEqual({ publish: true });
    expect(releasePlan(facts({ latest: undefined }))).toEqual({ publish: true });
  });

  it("only tags when npm already has the version from this commit", () => {
    expect(releasePlan(facts({ published: {}, latest: "1.2.3" }))).toEqual({ publish: false });
    expect(releasePlan(facts({ published: { gitHead: HEAD }, tagCommit: HEAD, latest: "1.2.3" }))).toEqual({ publish: false });
  });

  it("stops in every other case", () => {
    const stopped = {
      "a prerelease": facts({ version: "1.2.3-beta.1" }),
      "no changelog section": facts({ notes: "" }),
      "the tag on another commit": facts({ tagCommit: OTHER }),
      "a tag npm never got": facts({ tagCommit: HEAD }),
      "the same version as npm's latest, under another number": facts({ version: "1.2.2", latest: "1.2.3" }),
      "published from another commit": facts({ published: { gitHead: OTHER }, latest: "1.2.3" }),
    };
    for (const [name, value] of Object.entries(stopped)) {
      const plan = releasePlan(value);
      expect(plan.stop, name).toBeTruthy();
      expect(plan.publish, name).toBeUndefined();
    }
  });
});

describe("the embedder packages", () => {
  const mac = "vine-context-embedder-darwin-arm64";
  const linux = "vine-context-embedder-linux-x64";
  const pins = (version: string): Pin[] => [{ name: mac, version }, { name: linux, version }];
  const has = (...versions: string[]) => ({ versions: ["0.0.0-stage", ...versions], latest: versions.at(-1) });

  it("are the five package.json pins", () => {
    const found = embedderPins(JSON.parse(readFileSync(join(root, "package.json"), "utf8")));
    expect(found.map((pin) => pin.name).sort()).toEqual(["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64", "win32-x64"].map((key) => `vine-context-embedder-${key}`));
    expect(embedderPins({ optionalDependencies: { [mac]: "1.0.0", fsevents: "2.0.0" } })).toEqual([{ name: mac, version: "1.0.0" }]);
    expect(embedderPins({})).toEqual([]);
  });

  it("are left alone while npm has every pinned version", () => {
    expect(embedderPlan(pins("0.1.0"), { [mac]: has("0.1.0"), [linux]: has("0.1.0") })).toEqual({ missing: [] });
    expect(embedderPlan(pins("0.1.0"), { [mac]: has("0.1.0", "0.2.0"), [linux]: has("0.1.0", "0.2.0") })).toEqual({ missing: [] });
  });

  it("are published when the pin moved to a version npm lacks: all of them, or the ones a run cut short left", () => {
    expect(embedderPlan(pins("0.2.0"), { [mac]: has("0.1.0"), [linux]: has("0.1.0") })).toEqual({ missing: pins("0.2.0") });
    expect(embedderPlan(pins("0.2.0"), { [mac]: has("0.1.0", "0.2.0"), [linux]: has("0.1.0") })).toEqual({ missing: [{ name: linux, version: "0.2.0" }] });
    expect(embedderPlan(pins("0.1.0"), {})).toEqual({ missing: pins("0.1.0") });
  });

  it("stop the release when a pin is a range, or a missing version older than npm's latest", () => {
    expect(embedderPlan(pins("^0.1.0"), { [mac]: has("0.1.0"), [linux]: has("0.1.0") }).stop).toBeTruthy();
    expect(embedderPlan(pins("0.1.5"), { [mac]: has("0.1.0", "0.2.0"), [linux]: has("0.1.0", "0.2.0") }).stop).toBeTruthy();
  });
});

describe("the embedder pin check", async () => {
  const { embedderMoved } = (await import("../scripts/embedder-moved.mjs" as string)) as {
    embedderMoved(facts: { released: string; pins: Record<string, string>; changed: string[] }): { ok?: string; fail?: string };
  };
  const pins = (mac: string, linux = mac) => ({ "vine-context-embedder-darwin-arm64": mac, "vine-context-embedder-linux-x64": linux });

  it("passes while the embedder is as it was released", () => {
    expect(embedderMoved({ released: "0.1.0", pins: pins("0.1.0"), changed: [] }).ok).toBeTruthy();
  });

  it("passes when the embedder changed and every pin moved", () => {
    expect(embedderMoved({ released: "0.1.0", pins: pins("0.2.0"), changed: ["native/embedder/Cargo.lock"] }).ok).toBeTruthy();
  });

  it("fails when the embedder changed and a pin still has the released version", () => {
    expect(embedderMoved({ released: "0.1.0", pins: pins("0.1.0"), changed: ["native/embedder/src/lib.rs"] }).fail).toContain("native/embedder/src/lib.rs");
    expect(embedderMoved({ released: "0.1.0", pins: pins("0.2.0", "0.1.0"), changed: ["scripts/pack-embedder.mjs"] }).fail).toBeTruthy();
  });

  it("is part of the version check, and has a tag to compare with after a release", () => {
    expect(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts["versions:check"]).toContain("scripts/embedder-moved.mjs --strict");
    expect(readFileSync(join(root, ".github/workflows/release.yml"), "utf8")).toContain("refs/tags/embedder-v$version");
  });
});

describe("the release workflow", () => {
  // A Windows checkout may have CRLF line ends.
  const workflow = readFileSync(join(root, ".github/workflows/release.yml"), "utf8").replace(/\r\n/g, "\n");

  it("runs on a merge to main that changes package.json, or by hand, and asks the plan before it publishes", () => {
    expect(workflow).toMatch(/^on:\n {2}push:\n {4}branches: \[main\]\n(?: {4}#.*\n)* {4}paths: \[package\.json\]\n {2}workflow_dispatch:/m);
    expect(workflow).not.toMatch(/^ {2}(pull_request|pull_request_target|schedule):/m);
    const publishJob = workflow.slice(workflow.indexOf("\n  publish:"));
    expect(publishJob.indexOf("node scripts/release-plan.mjs")).toBeGreaterThan(0);
    expect(publishJob.indexOf("node scripts/release-plan.mjs")).toBeLessThan(publishJob.indexOf("npm publish"));
  });

  it("releases on a merge only a version npm lacks and no tag has", () => {
    expect(releaseDue({})).toBe(true);
    expect(releaseDue({ published: { gitHead: "a".repeat(40) } })).toBe(false);
    expect(releaseDue({ tagCommit: "a".repeat(40) })).toBe(false);
    // The check, and so the publish, wait for the due job; a run started by hand skips its question.
    expect(workflow).toMatch(/\n {2}check:\n {4}name: Check\n {4}needs: due\n {4}if: needs\.due\.outputs\.release == 'true'/);
    expect(workflow).toContain("release: ${{ github.event_name != 'push' || steps.due.outputs.release == 'true' }}");
    expect(workflow).toMatch(/if: github\.event_name == 'push'\n {8}run: node scripts\/release-plan\.mjs --due/);
  });

  it("publishes the embedder packages before vine-context, and from this file", () => {
    const publishJob = workflow.slice(workflow.indexOf("\n  publish:"));
    expect(publishJob.indexOf("Publish the embedder packages")).toBeGreaterThan(0);
    expect(publishJob.indexOf("Publish the embedder packages")).toBeLessThan(publishJob.indexOf("Publish to npm"));
    // npm trusts release.yml by name: a publish from the workflow it calls would be refused.
    expect(readFileSync(join(root, ".github/workflows/embedder.yml"), "utf8")).not.toMatch(/npm publish/);
  });
});
