// Builds the page as it is published (GitHub Pages, .github/workflows/web.yml) into
// apps/web/dist-site: the app and its worker only, without the test pages or source maps.
//   node apps/web/site.mjs
// Every address in the page is relative, so the folder works from any path on any host.
import { readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const out = join(dirname(fileURLToPath(import.meta.url)), "dist-site");
rmSync(out, { recursive: true, force: true });
process.env.VINE_WEB_DIST = "dist-site";
process.env.VINE_WEB_ENTRIES = "app,worker";
await import("./build.mjs");
const TEST_PAGES = ["bench.html", "selftest.html", "chattest.html"];
for (const f of readdirSync(out, { recursive: true })) if (f.endsWith(".map") || TEST_PAGES.includes(f)) rmSync(join(out, f));
// Pages serves the files as they are, with no Jekyll pass over them.
writeFileSync(join(out, ".nojekyll"), "");
console.log(`site: ${readdirSync(out, { recursive: true }).length} files in ${out}`);
