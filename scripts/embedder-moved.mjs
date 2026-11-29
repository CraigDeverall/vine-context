#!/usr/bin/env node
// Did the embedder's pinned version move when the embedder changed?
//
// The embedder packages are released only when their pin in
// optionalDependencies moves (scripts/release-plan.mjs), so a change to the
// embedder that lands under the old pin is never published. This compares the
// working tree with the latest embedder release tag (embedder-v1.2.3, made by
// the release workflow): if what the packages are built from changed and a
// pin still has that tag's version, it says so.
//
//   node scripts/embedder-moved.mjs            a warning (a GitHub annotation in CI); always exits 0
//   node scripts/embedder-moved.mjs --strict   exits 1 instead: what `npm run versions:check` and CI run
//
// It needs the tags and history (in CI: a checkout with fetch-depth 0).

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = resolve(import.meta.dirname, "..");

/** What an embedder package is built from: the addon's code and dependencies, and the scripts that fetch the model and assemble the package. */
export const SOURCES = ["native/embedder", "scripts/build-embedder.mjs", "scripts/pack-embedder.mjs"];

/**
 * `{ ok }` or `{ fail }`, each a sentence. `released` is the version of the
 * latest embedder release tag, `pins` the pinned versions by package name,
 * `changed` the source files that differ from that tag.
 */
export function embedderMoved({ released, pins, changed }) {
  if (!changed.length) return { ok: `the embedder has not changed since embedder-v${released}` };
  const stuck = Object.entries(pins).filter(([, version]) => version === released).map(([name]) => name);
  if (!stuck.length) return { ok: `${changed.length} embedder file(s) changed since embedder-v${released}, and the pins moved to ${[...new Set(Object.values(pins))].join(", ")}` };
  return { fail: `${changed.length} embedder file(s) changed since embedder-v${released} (${changed.slice(0, 3).join(", ")}${changed.length > 3 ? ", ..." : ""}), but ${stuck.length} embedder pin(s) in optionalDependencies are still ${released}: the change would never be published. Move the five pins to a new version and run \`npm install\`.` };
}

function main() {
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const strict = process.argv.includes("--strict");

  let tag;
  try {
    tag = git("describe", "--tags", "--abbrev=0", "--match", "embedder-v[0-9]*");
  } catch {
    console.log("skip  no embedder release tag found (or no history): nothing to compare with");
    return;
  }
  const { optionalDependencies = {} } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const pins = Object.fromEntries(Object.entries(optionalDependencies).filter(([name]) => name.startsWith("vine-context-embedder-")));
  const changed = git("diff", "--name-only", tag, "--", ...SOURCES).split("\n").filter(Boolean);

  const result = embedderMoved({ released: tag.slice("embedder-v".length), pins, changed });
  if (result.ok) return console.log(`ok    ${result.ok}`);
  console.log(process.env.GITHUB_ACTIONS ? `::${strict ? "error" : "warning"} title=Embedder pin not moved::${result.fail}` : `${strict ? "FAIL " : "warn "} ${result.fail}`);
  if (strict) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
