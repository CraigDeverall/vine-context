// A vine host in a terminal for testing the browser client against: the same
// Host class `vine` runs, node-datachannel, the public signalling relays.
//   npx tsx apps/web/test-host.ts <folder>
// It writes <folder>/code.txt (a join code; codes.txt has thirty) and keeps <folder>/state.json up
// to date (its claims, people and links). Each line appended to
// <folder>/say.txt becomes a claim from this host. VINE_ICE and
// VINE_TEST_RELAY_ONLY=1 set its ICE servers and allow only relayed links.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LocalHost } from "../../src/host/client.js";
import { Host } from "../../src/host/host.js";

type Row = Record<string, any>;
const dir = process.argv[2];
if (!dir) throw new Error("usage: tsx apps/web/test-host.ts <folder>");
mkdirSync(dir, { recursive: true });
process.env.VINE_EMBEDDER = "hash";
process.env.VINE_NO_UPDATE_CHECK = "1";

const host = await Host.start({
  dataDir: join(dir, "data"),
  graph: "mesh-test",
  user: "terminal-host",
  idleSeconds: 0,
  holdMs: 200,
  ...(process.env.VINE_TEST_RELAY_ONLY ? { icePolicy: "relay" as const } : {}),
  log: (m) => console.log(`host: ${m}`),
});
const local = await LocalHost.connect(host.socket);
const call = (tool: string, args: Row = {}) => local.request<any>("call", { tool, args });
// On a folder used before, the context and its claims are already there.
if (!((await call("beliefs", { limit: 1 })) as Row[]).length)
  for (const text of ["The release is scheduled for the first week of December.", "We chose Postgres over MongoDB for the billing service."]) await call("add_claim", { text });
// A code lets one machine in, so there is one for each browser that will be tried.
const codes: string[] = [];
for (let i = 1; i <= 30; i++) codes.push((await local.request<{ code: string }>("share", { label: `browser ${i}` })).code);
writeFileSync(join(dir, "code.txt"), codes[0] + "\n", { mode: 0o600 });
writeFileSync(join(dir, "codes.txt"), codes.join("\n") + "\n", { mode: 0o600 });
console.log("CODE READY");

let said = 0;
const say = join(dir, "say.txt");
setInterval(() => {
  void (async () => {
    const lines = existsSync(say) ? readFileSync(say, "utf8").split("\n").filter(Boolean) : [];
    for (const text of lines.slice(said)) await call("add_claim", { text });
    said = lines.length;
    const info = await local.request<Row>("info");
    const claims = ((await call("beliefs", { limit: 200 })) as Row[]).map((c) => `${c.text} [${c.recorded_by}]`).sort();
    writeFileSync(join(dir, "state.json"), JSON.stringify({ at: new Date().toISOString(), claims, people: (info.people ?? []).map((p: Row) => ({ name: p.name, role: p.role, online: p.online, route: p.route })) }, null, 1));
  })().catch((e) => console.log(`host: state failed: ${e.message}`));
}, 1000);
setTimeout(() => process.exit(0), 20 * 60_000);
