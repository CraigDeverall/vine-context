#!/usr/bin/env node
// Which bump do the notes in changes/ ask for?
//
//   node scripts/next-bump.mjs   prints patch, minor or major: the largest any note asks for
//
// It prints nothing and exits 1 when there are no notes, or when one can't be
// read. `npm run release:bump` and the version workflow
// (.github/workflows/version.yml) pass what it prints to `npm version`.

import { resolve } from "node:path";
import { highestBump, readNotes } from "./changes.mjs";

try {
  const level = highestBump(readNotes(resolve(import.meta.dirname, "..")));
  if (!level) throw new Error("changes/ holds no notes file: there is nothing to release.");
  console.log(level);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
