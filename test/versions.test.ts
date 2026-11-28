// Vine's version is written in several files, and agents decide whether an
// installed plugin needs updating by the plugin's copy. They must all agree:
// `npm version` keeps them so (scripts/sync-versions.mjs), and this catches a
// copy edited by hand or a new one nobody added to that script.

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { describe, expect, it } from "vitest";
import { runDoctor } from "../src/cli/doctor.js";
import { compareVersions, installedPlugins, versionMismatch } from "../src/core/versions.js";
import { LocalHost } from "../src/host/client.js";
import { socketPath } from "../src/host/state.js";

const root = resolve(import.meta.dirname, "..");
const json = (file: string) => JSON.parse(readFileSync(join(root, file), "utf8"));
const version: string = json("package.json").version;

describe("vine's version", () => {
  it("is the same in every file that carries it", () => {
    const lock = json("package-lock.json");
    expect({
      "package-lock.json": lock.version,
      "package-lock.json (root package)": lock.packages[""].version,
      "plugin/.claude-plugin/plugin.json": json("plugin/.claude-plugin/plugin.json").version,
      "plugin/.codex-plugin/plugin.json": json("plugin/.codex-plugin/plugin.json").version,
      "plugin/.mcp.json (VINE_PLUGIN_VERSION)": json("plugin/.mcp.json").mcpServers["vine-context"].env.VINE_PLUGIN_VERSION,
    }).toEqual({
      "package-lock.json": version,
      "package-lock.json (root package)": version,
      "plugin/.claude-plugin/plugin.json": version,
      "plugin/.codex-plugin/plugin.json": version,
      "plugin/.mcp.json (VINE_PLUGIN_VERSION)": version,
    });
  });

  it("pins every platform's embedder package to one version (their own, moved only when the embedder is published)", () => {
    const pins = Object.entries(json("package.json").optionalDependencies as Record<string, string>).filter(([name]) => name.startsWith("vine-context-embedder-"));
    expect(pins.length).toBeGreaterThanOrEqual(5);
    expect(new Set(pins.map(([, v]) => v)).size).toBe(1);
    expect(json("package-lock.json").packages[""].optionalDependencies).toEqual(json("package.json").optionalDependencies);
  });

  it("stamps a packed embedder with its pinned version, not vine's", async () => {
    const { embedderVersion } = (await import("../scripts/embedder-version.mjs" as string)) as { embedderVersion(key?: string): string };
    const pins = json("package.json").optionalDependencies as Record<string, string>;
    expect(embedderVersion("darwin-arm64")).toBe(pins["vine-context-embedder-darwin-arm64"]);
    expect(() => embedderVersion("plan9-mips")).toThrow(/pins no exact version/);
    for (const script of ["scripts/pack-embedder.mjs", "scripts/pack-check.mjs"]) {
      const text = readFileSync(join(root, script), "utf8");
      expect(text).toContain("embedderVersion(");
      expect(text).not.toMatch(/const \{[^}]*\bversion\b[^}]*\} = JSON\.parse/);
    }
    expect(readFileSync(join(root, ".github/workflows/embedder.yml"), "utf8")).toContain("node scripts/embedder-version.mjs");
  });

  it("is bumped everywhere by the version script npm runs", () => {
    expect(json("package.json").scripts.version).toContain("scripts/sync-versions.mjs");
    const script = readFileSync(join(root, "scripts/sync-versions.mjs"), "utf8");
    for (const file of ["plugin/.claude-plugin/plugin.json", "plugin/.codex-plugin/plugin.json", "plugin/.mcp.json"]) {
      expect(script).toContain(`"${file}"`);
      expect(json("package.json").scripts.version).toContain(file);
    }
  });
});

describe("a plugin and a vine command of different versions", () => {
  it("orders versions by their numbers", () => {
    expect(compareVersions("0.1.10", "0.1.9")).toBeGreaterThan(0);
    expect(compareVersions("0.2.0", "0.10.0")).toBeLessThan(0);
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
    expect(compareVersions("1.0", "1.0.1")).toBeLessThan(0);
  });

  it("says which side to update, and nothing when they match or the plugin's version isn't known", () => {
    expect(versionMismatch("0.2.0", "0.2.0")).toBeUndefined();
    expect(versionMismatch(undefined, "0.2.0")).toBeUndefined();
    expect(versionMismatch("0.3.0", "0.2.0")).toMatch(/plugin is 0\.3\.0.*vine command it runs is 0\.2\.0, which is older.*npm install -g vine-context/);
    expect(versionMismatch("0.1.0", "0.2.0")).toMatch(/which is newer\. Update the plugin.*claude plugin update.*codex plugin/);
  });

  it("finds the plugins each agent has installed, and doctor warns when one differs from vine", async () => {
    const home = mkdtempSync(join(tmpdir(), "vine-home-"));
    expect(installedPlugins({}, home)).toEqual([]);
    const none = await runDoctor({ network: false, env: {}, home });
    expect(none.checks.find((c) => c.name === "agent plugin")).toMatchObject({ level: "ok", detail: expect.stringContaining("none found") });

    mkdirSync(join(home, ".claude", "plugins"), { recursive: true });
    const claude = (v: string) =>
      writeFileSync(join(home, ".claude", "plugins", "installed_plugins.json"), JSON.stringify({ version: 2, plugins: { "vine-context@vine-context": [{ scope: "user", version: v }], "other@x": [{ version: "9.9.9" }] } }));
    claude(version);
    const codex = join(home, ".codex", "plugins", "cache", "vine-context", "vine-context");
    for (const v of ["0.0.9", "0.0.10"]) {
      mkdirSync(join(codex, v, ".codex-plugin"), { recursive: true });
      writeFileSync(join(codex, v, ".codex-plugin", "plugin.json"), "{}");
    }
    expect(installedPlugins({}, home)).toEqual([
      { agent: "Claude Code", version },
      { agent: "Codex", version: "0.0.10" },
    ]);
    const stale = (await runDoctor({ network: false, env: {}, home })).checks.find((c) => c.name === "agent plugin")!;
    expect(stale.level).toBe("warn");
    expect(stale.detail).toMatch(/Codex's vine-context plugin is 0\.0\.10/);
    expect(stale.detail).not.toMatch(/Claude Code's/);

    // Both the same as vine: fine.
    mkdirSync(join(codex, version, ".codex-plugin"), { recursive: true });
    writeFileSync(join(codex, version, ".codex-plugin", "plugin.json"), "{}");
    const same = (await runDoctor({ network: false, env: {}, home })).checks.find((c) => c.name === "agent plugin")!;
    expect(same).toMatchObject({ level: "ok", detail: `Claude Code ${version}, Codex ${version}: the same version as vine` });
  });

  it("is told to the agent once, on its first tool result, when the plugin that started vine mcp is another version", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "vine-test-"));
    const client = new Client({ name: "test", version: "0" });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ["--import", "tsx", "src/cli/index.ts", "mcp", "--graph", "versions"],
        env: { ...process.env, VINE_DATA_DIR: dataDir, VINE_USER: "v-user", VINE_PLUGIN_VERSION: "99.0.0" } as Record<string, string>,
        stderr: "ignore",
      }),
    );
    try {
      const said = async () => ((await client.callTool({ name: "context_info", arguments: {} })).content as { text: string }[]).map((c) => c.text).join("\n");
      expect(await said()).toMatch(new RegExp(`News: The agent's vine-context plugin is 99\\.0\\.0, but the vine command it runs is ${version.replace(/\./g, "\\.")}, which is older\\. Update vine: \`npm install -g vine-context\``));
      expect(await said()).not.toMatch(/plugin is 99/);
    } finally {
      await client.close();
      const host = await LocalHost.connect(socketPath(dataDir, "versions"));
      await host.request("shutdown");
      host.close();
    }
  });
});
