import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { packageRoot } from "./package-root.js";

// vine reaches a machine two ways: from npm, or as the standalone bundle that
// scripts/install.sh (macOS, Linux) or scripts/install.ps1 (Windows) unpacks
// (vine with its own Node, scripts/build-bundle.mjs). They update differently,
// so what vine tells people to run depends on which.

const INSTALLER_SH = "curl -fsSL https://github.com/vine-context/vine-context/releases/latest/download/install.sh | sh";
const INSTALLER_PS1 = "irm https://github.com/vine-context/vine-context/releases/latest/download/install.ps1 | iex";
const NPM = "npm install -g vine-context";

/** The command that installs the bundle, and updates it when run again (in PowerShell, on Windows). */
export const installer = (platform: NodeJS.Platform = process.platform): string => (platform === "win32" ? INSTALLER_PS1 : INSTALLER_SH);

/** The name of this platform's bundle on a GitHub release. */
export const bundleAsset = (platform = `${process.platform}-${process.arch}`): string => `vine-context-${platform}.${platform.startsWith("win32-") ? "zip" : "tar.gz"}`;

/**
 * The bundle's own folder if this vine runs from one, which holds the package
 * at app/node_modules/vine-context beside VERSION and runtime/node (node.exe on Windows).
 */
export function bundleHome(root: string = packageRoot()): string | undefined {
  const home = resolve(root, "..", "..", "..");
  return existsSync(join(home, "VERSION")) && (existsSync(join(home, "runtime", "node")) || existsSync(join(home, "runtime", "node.exe"))) ? home : undefined;
}

/** The command that updates this machine's vine. */
export const updateCommand = (root?: string, platform: NodeJS.Platform = process.platform): string => (bundleHome(root) ? installer(platform) : NPM);
