import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { packageRoot } from "./package-root.js";

// vine reaches a machine two ways: from npm, or as the standalone bundle that
// scripts/install.sh unpacks (vine with its own Node, scripts/build-bundle.mjs).
// They update differently, so what vine tells people to run depends on which.

/** The command that installs the bundle, and updates it when run again. */
export const INSTALLER = "curl -fsSL https://raw.githubusercontent.com/vine-context/vine-context/main/scripts/install.sh | sh";
const NPM = "npm install -g vine-context";

/**
 * The bundle's own folder if this vine runs from one, which holds the package
 * at app/node_modules/vine-context beside VERSION and runtime/node.
 */
export function bundleHome(root: string = packageRoot()): string | undefined {
  const home = resolve(root, "..", "..", "..");
  return existsSync(join(home, "VERSION")) && existsSync(join(home, "runtime", "node")) ? home : undefined;
}

/** The command that updates this machine's vine. */
export const updateCommand = (root?: string): string => (bundleHome(root) ? INSTALLER : NPM);
