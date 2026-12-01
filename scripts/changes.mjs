// Notes files: what each change says in the changelog, until a release gathers them.
//
// A pull request that changes shipped code adds one file under changes/
// (changes/README.md says how). The scripts that read them share this:
//   scripts/changes-check.mjs    asks a pull request for its notes file
//   scripts/next-bump.mjs        the version bump the notes ask for
//   scripts/gather-changes.mjs   moves them into CHANGELOG.md when the version is bumped
//   scripts/release-plan.mjs     stops a release that left some behind

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** The folder the notes are in, from the repository's root. */
export const CHANGES = "changes";

/** The bumps a note may ask for, smallest first. */
export const LEVELS = ["patch", "minor", "major"];

/**
 * A note's `{ bump, body }`. The front matter is optional and holds one line,
 * `bump: patch|minor|major`; without it the bump is patch. The body is what
 * goes in the changelog: a `### Heading` and the text under it. Throws a
 * sentence when the bump is not one of the three or the body has no heading.
 */
export function parseNote(text) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let bump = "patch";
  let from = 0;
  if (lines[0].trim() === "---") {
    const end = lines.findIndex((line, at) => at > 0 && line.trim() === "---");
    if (end < 0) throw new Error("its front matter has no closing ---");
    for (const line of lines.slice(1, end)) {
      if (!line.trim()) continue;
      const found = /^bump:\s*(.*?)\s*$/.exec(line);
      if (!found) throw new Error(`its front matter has a line that is not \`bump: ${LEVELS.join("|")}\`: ${line.trim()}`);
      if (!LEVELS.includes(found[1])) throw new Error(`its bump is "${found[1]}": use ${LEVELS.join(", ").replace(/, (\w+)$/, " or $1")}`);
      bump = found[1];
    }
    from = end + 1;
  }
  const body = lines.slice(from).join("\n").trim();
  if (!body.startsWith("### ")) throw new Error("it must start with a `### Heading`, as a changelog entry does");
  return { bump, body };
}

/** The names of the notes files in `root`'s changes/ folder, in file-name order. README.md is not a note. */
export function noteFiles(root) {
  const dir = join(root, CHANGES);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(".md") && name.toLowerCase() !== "readme.md")
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Every note, as `{ file, bump, body }`, in file-name order. Throws a sentence naming the file that can't be read as a note. */
export function readNotes(root) {
  return noteFiles(root).map((name) => {
    const file = `${CHANGES}/${name}`;
    try {
      return { file, ...parseNote(readFileSync(join(root, CHANGES, name), "utf8")) };
    } catch (error) {
      throw new Error(`${file}: ${error.message}`);
    }
  });
}

/** The largest bump the notes ask for, or undefined when there are none. */
export function highestBump(notes) {
  return LEVELS[Math.max(-1, ...notes.map((note) => LEVELS.indexOf(note.bump)))];
}
