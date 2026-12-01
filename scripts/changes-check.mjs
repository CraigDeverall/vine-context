#!/usr/bin/env node
// Does a change to shipped code come with a notes file?
//
// Agents decide whether an installed plugin needs updating by its version, so
// shipped code must reach a release. A pull request does not bump the
// version: it adds a notes file under changes/ (changes/README.md), and main
// makes the bump from the notes (.github/workflows/version.yml). Shipped code
// is anything under plugin/, src/, apps/ or models/. apps/web is left out:
// the browser client is not in the npm package or the plugin, and is
// published by itself (web.yml).
//
// It fails when:
//   - a notes file can't be read: a bump that is not patch, minor or major, or no `### Heading`
//   - this branch changed shipped code since it left main and adds no notes
//     file of its own. Someone else's does not count.
//   - shipped code changed since the latest release tag (v1.2.3), the version
//     is still that tag's and changes/ holds no notes
//   - this branch bumps the version and notes are still in changes/: the bump
//     was made without gathering them (scripts/gather-changes.mjs)
//
// The branch that bumps the version is the release: it needs no notes file.
//
//   node scripts/changes-check.mjs            a warning (a GitHub annotation in CI); always exits 0
//   node scripts/changes-check.mjs --strict   exits 1 instead: what `npm run versions:check` and CI run
//
// It needs the tags and history (in CI: a checkout with fetch-depth 0). The
// branch is compared with where it left origin/main, or the branch a pull
// request is for.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { CHANGES, readNotes } from "./changes.mjs";

const SHIPPED = ["plugin", "src", "apps", "models"];
const NOT_SHIPPED = [":(exclude)apps/web"];
const ADD = `Add ${CHANGES}/<name>.md, named after the change: a \`### Heading\` and the text for the changelog (see ${CHANGES}/README.md). Leave the version alone: main bumps it.`;
const some = (files) => `${files.slice(0, 3).join(", ")}${files.length > 3 ? ", ..." : ""}`;

/**
 * `{ ok }` or `{ fail }`, each a sentence.
 * `tag` is the latest release tag (undefined if there is none), `version`
 * package.json's, `changed` the shipped files that differ from the tag and
 * `notes` the notes files in changes/. `branch` has the shipped files
 * `changed` since the branch left main, the notes files it `added`, and
 * whether it `bumped` the version; on main itself it changed and added
 * nothing. It is undefined when there is no main to compare with.
 */
export function changesCheck({ tag, version, changed, notes, branch }) {
  if (branch?.bumped && notes.length) return { fail: `The version moved to ${version}, but ${CHANGES}/ still holds ${notes.length} notes file(s) (${some(notes)}): the bump was made without gathering them. Make it with \`npm run release:bump\`, which puts them in CHANGELOG.md.` };
  if (branch?.bumped) return { ok: `this branch bumps the version to ${version}: it is the release, and needs no notes file` };
  if (branch?.changed.length && !branch.added.length) return { fail: `${branch.changed.length} shipped file(s) changed on this branch (${some(branch.changed)}), but it adds no notes file, so the change would be in no release notes. ${ADD}` };
  if (tag && changed.length && `v${version}` === tag && !notes.length) return { fail: `${changed.length} shipped file(s) changed since ${tag} (${some(changed)}), the version is still ${version} and ${CHANGES}/ holds no notes file: nothing says a release is due. ${ADD}` };
  if (branch?.changed.length) return { ok: `${branch.changed.length} shipped file(s) changed on this branch, and it adds ${some(branch.added)}` };
  if (!tag) return { ok: "no release tag found (or no history), and this branch changes nothing shipped" };
  if (!changed.length) return { ok: `nothing shipped has changed since ${tag}` };
  if (`v${version}` !== tag) return { ok: `${changed.length} shipped file(s) changed since ${tag}, and the version moved to ${version}` };
  return { ok: `${changed.length} shipped file(s) changed since ${tag}, and ${notes.length} notes file(s) wait for the next release` };
}

/** The facts `changesCheck` takes, read from the repository at `root`. `base` is the branch to compare with. Throws when a notes file can't be read. */
export function changesFacts(root, base = `origin/${process.env.GITHUB_BASE_REF || "main"}`) {
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const lines = (...args) => git(...args).split("\n").filter(Boolean);
  const shipped = (since) => lines("diff", "--name-only", since, "--", ...SHIPPED, ...NOT_SHIPPED);
  const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const notes = readNotes(root).map((note) => note.file);

  let tag;
  try {
    tag = git("describe", "--tags", "--abbrev=0", "--match", "v[0-9]*");
  } catch {
    // No release tag, or no history.
  }
  let branch;
  try {
    const left = git("merge-base", "HEAD", base);
    const there = new Set(lines("ls-tree", "-r", "--name-only", left, "--", CHANGES));
    branch = {
      changed: shipped(left),
      added: notes.filter((file) => !there.has(file)),
      bumped: JSON.parse(git("show", `${left}:package.json`)).version !== version,
    };
  } catch {
    // No such branch here, or no history: only the tag is compared.
  }
  return { tag, version, changed: tag ? shipped(tag) : [], notes, branch };
}

function main() {
  const strict = process.argv.includes("--strict");
  let result;
  try {
    result = changesCheck(changesFacts(resolve(import.meta.dirname, "..")));
  } catch (error) {
    result = { fail: error.message };
  }
  if (result.ok) return console.log(`ok    ${result.ok}`);
  console.log(process.env.GITHUB_ACTIONS ? `::${strict ? "error" : "warning"} title=No notes file::${result.fail}` : `${strict ? "FAIL " : "warn "} ${result.fail}`);
  if (strict) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
