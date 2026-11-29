#!/usr/bin/env node
// May this commit be released, and what is left to do?
//
// The release workflow (.github/workflows/release.yml) runs this before it
// checks anything else, and again right before it publishes. It releases the
// version package.json carries: the bump and the changelog section land in a
// pull request first (`npm version patch`), so nothing here changes a file.
//
//   node scripts/release-plan.mjs                  say what a release would do; exit 1 if it may not go ahead
//   node scripts/release-plan.mjs --notes FILE     also write the release notes (the version's changelog section) to FILE
//
// It stops when:
//   - the version is not a plain 1.2.3
//   - CHANGELOG.md has no section for it
//   - its tag (v1.2.3) is on another commit, or exists while npm lacks the version
//   - npm lacks the version and it is not newer than npm's latest
//   - npm has the version, published from another commit
//
// When npm already has the version and the tag is missing or on this commit,
// the release was cut short: only the tag and the GitHub release are left.
//
// It needs the tags (in CI: a checkout with fetch-depth 0) and npm's registry.
// In GitHub Actions it sets the step outputs `version` and `publish`.

import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = resolve(import.meta.dirname, "..");

/** The body of a version's section in the changelog ("## 1.2.3 (date)" up to the next "## "), or "" if it has none. */
export function changelogSection(changelog, version) {
  const lines = changelog.split(/\r?\n/);
  const start = lines.findIndex((line) => line.startsWith("## ") && line.slice(3).trim().split(/\s+/)[0] === version);
  if (start < 0) return "";
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return (end < 0 ? rest : rest.slice(0, end)).join("\n").trim();
}

/** Compares two plain versions (1.2.3): below zero when a is older, above when newer. */
export function compareReleases(a, b) {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

/**
 * What to do, from the facts: `{ publish }` or `{ stop }`.
 * `tagCommit` is the commit the version's tag is on, `published` npm's entry
 * for the version, `latest` npm's latest version; each is undefined if absent.
 */
export function releasePlan({ version, notes, head, tagCommit, published, latest }) {
  const tag = `v${version}`;
  const bump = "Bump the version in a pull request (`npm version patch`), then release again.";
  if (!/^\d+\.\d+\.\d+$/.test(version)) return { stop: `The version is ${version}: this workflow releases plain versions (1.2.3) only.` };
  if (!notes) return { stop: `CHANGELOG.md has no section for ${version} ("## ${version} (date)"), so there are no release notes.` };
  if (tagCommit && tagCommit !== head) return { stop: `${tag} is already on another commit (${tagCommit.slice(0, 7)}). ${bump}` };
  if (!published) {
    if (tagCommit) return { stop: `${tag} exists but npm has no ${version}. Delete the tag if that release never happened, or bump the version.` };
    if (latest && compareReleases(version, latest) <= 0) return { stop: `${version} is not newer than npm's latest, ${latest}. ${bump}` };
    return { publish: true };
  }
  if (published.gitHead && published.gitHead !== head) return { stop: `npm's ${version} was published from another commit (${published.gitHead.slice(0, 7)}). ${bump}` };
  return { publish: false };
}

async function main() {
  const { name, version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const notes = changelogSection(readFileSync(join(root, "CHANGELOG.md"), "utf8"), version);
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const head = git("rev-parse", "HEAD");
  let tagCommit;
  try {
    tagCommit = git("rev-parse", "--quiet", "--verify", `refs/tags/v${version}^{commit}`);
  } catch {
    // No such tag.
  }

  const response = await fetch(`https://registry.npmjs.org/${name}`);
  if (!response.ok && response.status !== 404) throw new Error(`npm's registry answered ${response.status} for ${name}`);
  const registry = response.ok ? await response.json() : {};
  const latest = registry["dist-tags"]?.latest;
  const published = registry.versions?.[version];

  const plan = releasePlan({ version, notes, head, tagCommit, published, latest });
  if (plan.stop) {
    console.log(process.env.GITHUB_ACTIONS ? `::error title=Not released::${plan.stop}` : `FAIL  ${plan.stop}`);
    process.exit(1);
  }
  console.log(plan.publish
    ? `ok    ${name} ${version} at ${head.slice(0, 7)}: publish to npm (latest there is ${latest ?? "none"}), then tag v${version} and make the GitHub release`
    : `ok    ${name} ${version} is on npm already: only the tag v${version} and the GitHub release are left`);

  const at = process.argv.indexOf("--notes");
  if (at >= 0) {
    const file = process.argv[at + 1];
    if (!file) throw new Error("--notes needs a file to write");
    writeFileSync(file, `${notes}\n`);
  }
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\npublish=${plan.publish}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
