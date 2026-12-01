#!/usr/bin/env node
// Moves the notes in changes/ into CHANGELOG.md, as the new version's section.
//
// `npm version <patch|minor|major>` runs this (the "version" script) after
// scripts/sync-versions.mjs, so the bump, the changelog section and the
// removed notes are one commit. It:
//   - builds "## 1.2.3 (2026-01-02)" from the notes, in file-name order, without their front matter
//   - puts it above the other sections in CHANGELOG.md
//   - deletes the notes it gathered (changes/README.md stays)
//   - stages CHANGELOG.md and changes/
//
// With no notes it changes nothing, so a section written by hand still works.

import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { CHANGES, readNotes } from "./changes.mjs";

/** Today as 2026-01-02, in this machine's time zone. */
export function today(now = new Date()) {
  const two = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/** The changelog with a section for `version` put above its other sections. `bodies` are the notes, in order. */
export function withSection(changelog, version, date, bodies) {
  const section = `## ${version} (${date})\n\n${bodies.join("\n\n")}\n`;
  const lines = changelog.replace(/\r\n/g, "\n").split("\n");
  const first = lines.findIndex((line) => line.startsWith("## "));
  if (first < 0) return `${lines.join("\n").trimEnd()}\n\n${section}`;
  return [...lines.slice(0, first), ...section.split("\n"), ...lines.slice(first)].join("\n");
}

/**
 * Gathers the notes under `root` into its CHANGELOG.md and deletes them.
 * Returns the files it gathered, none when there were no notes. Throws when
 * the changelog already has a section for the version.
 */
export function gatherChanges({ root, version, date = today() }) {
  const notes = readNotes(root);
  if (!notes.length) return [];
  const path = join(root, "CHANGELOG.md");
  const changelog = readFileSync(path, "utf8");
  if (changelog.split(/\r?\n/).some((line) => line.startsWith("## ") && line.slice(3).trim().split(/\s+/)[0] === version)) {
    throw new Error(`CHANGELOG.md already has a section for ${version}, and ${CHANGES}/ holds notes for it too. Keep one: delete the section, or move its text into a notes file.`);
  }
  writeFileSync(path, withSection(changelog, version, date, notes.map((note) => note.body)));
  for (const note of notes) rmSync(join(root, note.file));
  return notes.map((note) => note.file);
}

function main() {
  const root = resolve(import.meta.dirname, "..");
  const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  let gathered;
  try {
    gathered = gatherChanges({ root, version });
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  if (!gathered.length) return console.log(`${CHANGES}/ holds no notes: CHANGELOG.md is left as it is`);
  execFileSync("git", ["add", "-A", "--", "CHANGELOG.md", CHANGES], { cwd: root, stdio: "inherit" });
  console.log(`CHANGELOG.md: ${version} gathered from ${gathered.join(", ")}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
