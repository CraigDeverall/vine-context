#!/usr/bin/env node
// The embedder packages' version: the one vine pins in optionalDependencies.
//
// The embedder is built and published apart from vine, and only when it
// changes, so it has its own version. The pin is that version's one home: the
// package assembled by pack-embedder.mjs is stamped with it, so a rebuilt
// embedder is always the one vine asks for. To release a new embedder, change
// the five pins in package.json (and run `npm install` for the lock file),
// then build and publish the packages.
//
//   node scripts/embedder-version.mjs    prints it, for this platform's package

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = resolve(import.meta.dirname, "..");

export function embedderVersion(key = `${process.platform}-${process.arch}`) {
  const pins = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).optionalDependencies ?? {};
  const name = `vine-context-embedder-${key}`;
  const version = pins[name];
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+/.test(version)) throw new Error(`package.json pins no exact version for ${name} in optionalDependencies.`);
  return version;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log(embedderVersion());
