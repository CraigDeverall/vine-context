#!/usr/bin/env node
// Did the version move when shipped code changed?
//
// Agents decide whether an installed plugin needs updating by its version, so
// code that ships under an old version leaves installs stale. This compares
// the working tree with the latest release tag (v1.2.3): if anything under
// plugin/, src/, apps/ or models/ changed and package.json still has that
// tag's version, it says so. apps/web is left out: the browser client is not
// in the npm package or the plugin, and is published by itself (web.yml).
//
//   node scripts/version-moved.mjs            a warning (a GitHub annotation in CI); always exits 0
//   node scripts/version-moved.mjs --strict   exits 1 instead: what `npm run versions:check` and CI run
//
// It needs the tags and history (in CI: a checkout with fetch-depth 0).

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const SHIPPED = ["plugin", "src", "apps", "models"];
const NOT_SHIPPED = [":(exclude)apps/web"];
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const strict = process.argv.includes("--strict");

let tag;
try {
  tag = git("describe", "--tags", "--abbrev=0", "--match", "v[0-9]*");
} catch {
  console.log("skip  no release tag found (or no history): nothing to compare with");
  process.exit(0);
}
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const changed = git("diff", "--name-only", tag, "--", ...SHIPPED, ...NOT_SHIPPED).split("\n").filter(Boolean);

if (!changed.length) console.log(`ok    nothing shipped has changed since ${tag}`);
else if (`v${version}` !== tag) console.log(`ok    ${changed.length} shipped file(s) changed since ${tag}, and the version moved to ${version}`);
else {
  const message = `${changed.length} shipped file(s) changed since ${tag}, but the version is still ${version}: installed plugins won't update. Bump it with \`npm version patch\` (or minor, or major).`;
  console.log(process.env.GITHUB_ACTIONS ? `::${strict ? "error" : "warning"} title=Version not bumped::${message}` : `${strict ? "FAIL " : "warn "} ${message}`);
  if (strict) process.exit(1);
}
