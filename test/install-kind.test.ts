import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { bundleHome, installer, updateCommand } from "../src/core/install-kind.js";

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A folder laid out as scripts/build-bundle.mjs lays the bundle out; returns the package's root inside it. */
function bundle(node = "node"): { home: string; root: string } {
  const home = mkdtempSync(join(tmpdir(), "vine-bundle-"));
  made.push(home);
  const root = join(home, "app", "node_modules", "vine-context");
  mkdirSync(root, { recursive: true });
  mkdirSync(join(home, "runtime"));
  writeFileSync(join(home, "runtime", node), "");
  writeFileSync(join(home, "VERSION"), "0.2.4\n");
  return { home, root };
}

describe("how this vine was installed", () => {
  it("in the installer's bundle: the update is the installer again", () => {
    const { home, root } = bundle();
    expect(bundleHome(root)).toBe(home);
    expect(updateCommand(root, "linux")).toBe("curl -fsSL https://github.com/vine-context/vine-context/releases/latest/download/install.sh | sh");
  });

  it("in the Windows installer's bundle: the update is the PowerShell installer again", () => {
    const { home, root } = bundle("node.exe");
    expect(bundleHome(root)).toBe(home);
    expect(updateCommand(root, "win32")).toBe("irm https://github.com/vine-context/vine-context/releases/latest/download/install.ps1 | iex");
    expect(installer("darwin")).toMatch(/install\.sh \| sh$/);
  });

  it("from npm, or in a clone: the update is npm's", () => {
    const dir = mkdtempSync(join(tmpdir(), "vine-npm-"));
    made.push(dir);
    const root = join(dir, "lib", "node_modules", "vine-context");
    mkdirSync(root, { recursive: true });
    expect(bundleHome(root)).toBeUndefined();
    expect(updateCommand(root)).toBe("npm install -g vine-context");
    expect(updateCommand()).toBe("npm install -g vine-context"); // this checkout
  });
});
