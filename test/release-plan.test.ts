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
const { changelogSection, compareReleases, releasePlan } = (await import("../scripts/release-plan.mjs" as string)) as {
  changelogSection(changelog: string, version: string): string;
  compareReleases(a: string, b: string): number;
  releasePlan(facts: Facts): { publish?: boolean; stop?: string };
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

describe("the release workflow", () => {
  const workflow = readFileSync(join(root, ".github/workflows/release.yml"), "utf8");

  it("is started by hand only, and asks the plan before it publishes", () => {
    expect(workflow).toMatch(/^on:\n {2}workflow_dispatch:/m);
    expect(workflow).not.toMatch(/^ {2}(push|pull_request|schedule):/m);
    const publishJob = workflow.slice(workflow.indexOf("\n  publish:"));
    expect(publishJob.indexOf("node scripts/release-plan.mjs")).toBeGreaterThan(0);
    expect(publishJob.indexOf("node scripts/release-plan.mjs")).toBeLessThan(publishJob.indexOf("run: npm publish"));
  });
});
