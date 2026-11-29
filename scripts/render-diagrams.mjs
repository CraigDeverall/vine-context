// Renders docs/diagrams/*.mmd to the PNGs the README shows. npmjs.com does not
// draw Mermaid, so the README uses images. Run: npm run diagrams
// Uses an installed Chrome when PUPPETEER_EXECUTABLE_PATH is set.
import { execFileSync } from "node:child_process";
import { readdirSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, basename } from "node:path";

const cli = "@mermaid-js/mermaid-cli@12.2.0";
const themes = [
  ["light", ["-b", "white"]],
  ["dark", ["-t", "dark", "-b", "#0d1117"]],
];
const extra = [];
if (process.env.PUPPETEER_EXECUTABLE_PATH) {
  const cfg = join(mkdtempSync(join(tmpdir(), "mmdc-")), "puppeteer.json");
  writeFileSync(cfg, JSON.stringify({ executablePath: process.env.PUPPETEER_EXECUTABLE_PATH }));
  extra.push("-p", cfg);
}
for (const file of readdirSync("docs/diagrams").filter((f) => f.endsWith(".mmd"))) {
  for (const [name, args] of themes) {
    const out = `docs/images/${basename(file, ".mmd")}-${name}.png`;
    execFileSync("npx", ["-y", cli, "-i", join("docs/diagrams", file), "-o", out, "-s", "2", "-q", ...args, ...extra], { stdio: "inherit" });
    console.log(out);
  }
}
