#!/usr/bin/env node
// Builds the standalone bundle for this platform: vine as npm would publish
// it, its production dependencies, and a Node to run it, so the machine it is
// installed on needs neither Node nor npm. scripts/install.sh installs it on
// macOS and Linux, and scripts/install.ps1 on Windows.
// Run after a build: `npm run build && node scripts/build-bundle.mjs`.
//
//   node scripts/build-bundle.mjs                 download the pinned Node from nodejs.org
//   node scripts/build-bundle.mjs --node <path>   use this Node binary instead
//   node scripts/build-bundle.mjs --out <dir>     write there instead of bundle/
//
// It writes <out>/vine-context-<os>-<arch>.tar.gz and its .sha256 (a .zip on
// Windows). The archive holds one folder:
//
//   vine-context/
//     VERSION                       vine's version
//     bin/vine                      the launcher (bin\vine.cmd on Windows)
//     runtime/node                  the Node it runs (runtime\node.exe on Windows)
//     app/node_modules/vine-context the package, with its dependencies beside it
//
// The native parts are the prebuilt packages npm picks for the platform this
// script runs on, so a bundle is built on the platform it is for. On Windows
// the launcher is a .cmd that starts the bundled node.exe, which is the one
// nodejs.org signs: the bundle adds no .exe of its own.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { embedderVersion } from "./embedder-version.mjs";

// The Node the bundle ships. Any release vine's `engines` accepts will do.
const NODE_VERSION = "22.17.0";

const root = resolve(import.meta.dirname, "..");
const key = `${process.platform}-${process.arch}`;
const windows = process.platform === "win32";
if (windows && process.arch !== "x64") throw new Error(`The standalone bundle is built for Windows x64 only, not ${process.arch}.`);
// nodejs.org's name for the platform, and the archive each side unpacks.
const nodeKey = windows ? `win-${process.arch}` : key;
const ext = windows ? "zip" : "tar.gz";

const args = process.argv.slice(2);
const option = (name) => {
  const i = args.indexOf(name);
  if (i === -1) return undefined;
  if (!args[i + 1]) throw new Error(`${name} needs a value`);
  return args[i + 1];
};
const nodeFrom = option("--node");
const out = resolve(option("--out") ?? join(root, "bundle"));

// Windows' own bsdtar, which reads and writes zip files. Git's GNU tar can come first on a runner's PATH.
const TAR = windows ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
// npm is npm.cmd on Windows, and Node starts a .cmd only through the shell, which takes one quoted line.
const shellQuote = (a) => (/^[\w@%+=:,./\\-]+$/.test(a) ? a : `"${a}"`);
const run = (cmd, argv, cwd) =>
  windows && cmd === "npm"
    ? execFileSync([cmd, ...argv].map(shellQuote).join(" "), { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], shell: true })
    : execFileSync(cmd, argv, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

const LAUNCHER = `#!/bin/sh
# Starts vine with the Node shipped beside it, so none has to be installed.
self=$0
while [ -L "$self" ]; do
  target=$(readlink "$self")
  case $target in
    /*) self=$target ;;
    *) self=$(dirname "$self")/$target ;;
  esac
done
root=$(cd "$(dirname "$self")/.." && pwd)
exec "$root/runtime/node" "$root/app/node_modules/vine-context/dist/cli.js" "$@"
`;

// %~dp0 is this file's folder, with a trailing backslash. The quotes keep a
// folder with spaces in it (C:\Users\Jo Smith\...) whole.
const LAUNCHER_CMD = [
  "@echo off",
  "rem Starts vine with the Node shipped beside it, so none has to be installed.",
  `"%~dp0..\\runtime\\node.exe" "%~dp0..\\app\\node_modules\\vine-context\\dist\\cli.js" %*`,
  "",
].join("\r\n");

/** Downloads the official Node for this platform, checks it against the release's SHASUMS256.txt and returns the binary's path. */
async function downloadNode(into) {
  const name = `node-v${NODE_VERSION}-${nodeKey}`;
  const file = `${name}.${windows ? "zip" : "tar.gz"}`;
  const base = `https://nodejs.org/dist/v${NODE_VERSION}`;
  const get = async (url) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  };
  const archive = join(into, file);
  writeFileSync(archive, await get(`${base}/${file}`));
  const sums = (await get(`${base}/SHASUMS256.txt`)).toString("utf8");
  const expected = sums.split("\n").find((l) => l.trimEnd().endsWith(`  ${file}`))?.split(" ")[0];
  if (!expected) throw new Error(`SHASUMS256.txt has no line for ${file}`);
  const actual = sha256(archive);
  if (actual !== expected) throw new Error(`${file} has sha256 ${actual}, and nodejs.org lists ${expected}`);
  const inside = windows ? `${name}/node.exe` : `${name}/bin/node`;
  run(TAR, [windows ? "-xf" : "-xzf", archive, "-C", into, inside], into);
  return join(into, ...inside.split("/"));
}

const work = mkdtempSync(join(tmpdir(), "vine-bundle-"));
try {
  if (!existsSync(join(root, "dist", "cli.js"))) throw new Error("dist/cli.js is missing. Run `npm run build` first.");
  const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

  const top = join(work, "vine-context");
  for (const d of ["bin", "runtime", "app"]) mkdirSync(join(top, d), { recursive: true });

  // The package exactly as npm would publish it, installed with only what it needs to run.
  run("npm", ["pack", "--ignore-scripts", "--pack-destination", work], root);
  const tarball = readdirSync(work).find((f) => f.endsWith(".tgz"));
  if (!tarball) throw new Error("npm pack made no tarball");

  // A locally built embedder package (`npm run pack:embedder`) wins over the registry's.
  let embedder;
  try {
    embedder = join(root, "native", "embedder", "npm", `vine-context-embedder-${key}-${embedderVersion(key)}.tgz`);
  } catch {
    embedder = undefined; // no embedder for this platform
  }
  const withLocalEmbedder = embedder !== undefined && existsSync(embedder);

  const app = join(top, "app");
  run("npm", ["install", "--prefix", app, "--omit=dev", "--no-audit", "--no-fund", join(work, tarball), ...(withLocalEmbedder ? [embedder] : [])], work);
  // npm's own command shims point at a Node on PATH: the launcher replaces them.
  rmSync(join(app, "node_modules", ".bin"), { recursive: true, force: true });

  const node = nodeFrom ? resolve(nodeFrom) : await downloadNode(work);
  const runtime = join(top, "runtime", windows ? "node.exe" : "node");
  const launcher = join(top, "bin", windows ? "vine.cmd" : "vine");
  copyFileSync(node, runtime);
  if (windows) writeFileSync(launcher, LAUNCHER_CMD);
  else {
    chmodSync(runtime, 0o755);
    writeFileSync(launcher, LAUNCHER, { mode: 0o755 });
  }
  writeFileSync(join(top, "VERSION"), `${version}\n`);

  // The bundle has to work before it is worth packing, with no other Node in reach.
  const env = windows
    ? {
        // What Windows itself needs to start a process, and no Node.
        PATH: [join(process.env.SystemRoot ?? "C:\\Windows", "System32"), process.env.SystemRoot ?? "C:\\Windows"].join(";"),
        ...Object.fromEntries(["SystemRoot", "SystemDrive", "ComSpec", "PATHEXT", "TEMP", "TMP", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "HOMEDRIVE", "HOMEPATH"].filter((k) => process.env[k]).map((k) => [k, process.env[k]])),
        VINE_DATA_DIR: join(work, "data"),
      }
    : { PATH: "/usr/bin:/bin", HOME: process.env.HOME ?? work, VINE_DATA_DIR: join(work, "data") };
  const vine = (argv) =>
    windows
      ? execFileSync([launcher, ...argv].map(shellQuote).join(" "), { cwd: work, encoding: "utf8", env, shell: true, stdio: ["ignore", "pipe", "inherit"] })
      : execFileSync(launcher, argv, { cwd: work, encoding: "utf8", env, stdio: ["ignore", "pipe", "inherit"] });
  const reported = vine(["--version"]).trim();
  if (!reported.includes(version)) throw new Error(`the bundled vine reports "${reported}", and package.json says ${version}`);
  const runtimeVersion = execFileSync(runtime, ["--version"], { encoding: "utf8" }).trim();
  process.stdout.write(vine(["doctor"]));

  mkdirSync(out, { recursive: true });
  const archive = join(out, `vine-context-${key}.${ext}`);
  rmSync(archive, { force: true });
  // bsdtar picks zip from the name (-a).
  run(TAR, windows ? ["-a", "-cf", archive, "-C", work, "vine-context"] : ["-czf", archive, "-C", work, "vine-context"], work);
  writeFileSync(`${archive}.sha256`, `${sha256(archive)}  vine-context-${key}.${ext}\n`);

  const mb = (statSync(archive).size / 1024 / 1024).toFixed(1);
  console.log(`\nbundle ok: vine-context ${version} for ${key}, Node ${runtimeVersion}${withLocalEmbedder ? ", with the locally built embedder" : ""}`);
  console.log(`${archive} (${mb} MB)`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
