// Vine Context in a browser: this worker is a whole vine machine. It runs the
// same host as `vine` in a terminal (src/host/host.ts, unchanged), with the
// Node parts it needs supplied by platform/: files in memory saved to OPFS,
// the WASM build of Relate, WebRTC and WebSocket from the browser, and the
// local socket as an in-memory pair. The page talks to it in messages.
import "./platform/globals.js";
import modelYaml from "../../models/temporal-claims/model.yaml";
import toolsYaml from "../../models/temporal-claims/tools.yaml";
import instructions from "../../models/temporal-claims/instructions.md";
import { version } from "../../package.json";
import { fingerprint, loadIdentity } from "../../src/core/identity.js";
import { LocalHost } from "../../src/host/client.js";
import { Host, placeReplica, type HostOptions } from "../../src/host/host.js";
import { hostDir } from "../../src/host/state.js";
import { joinWithCode } from "../../src/p2p/join.js";
import { DEFAULT_STUN } from "../../src/p2p/ice.js";
import { parseCode } from "../../src/p2p/link.js";
import { nostrSignaller } from "../../src/p2p/signal.js";
import { fromPage } from "./platform/datachannel.js";
import { existsSync, readdirSync, seed } from "./platform/fs.js";
import { persist } from "./platform/persist.js";
import { counts, prepareStore } from "./platform/relate.js";

const DATA = "/data";
let profile = "main";
const hosts = new Map<string, { host: Host; local: LocalHost }>();
const post = (m: unknown) => (self as unknown as Worker).postMessage(m);
const log = (context: string, msg: string) => post({ event: "log", data: { context, msg } });

interface Ice {
  servers?: (string | { hostname: string; port: number; username?: string; password?: string; relayType?: string })[];
  policy?: "all" | "relay";
}

async function boot(p: { profile?: string; user?: string }) {
  profile = /^[a-z0-9]{1,12}$/.test(p.profile ?? "") ? p.profile! : "main";
  process.env.VINE_EMBEDDER = "hash";
  process.env.VINE_NO_UPDATE_CHECK = "1";
  if (p.user) process.env.VINE_USER = p.user;
  // What vine ships with, where it looks for it (src/core/package-root.ts walks up from this script to package.json).
  seed({
    "/package.json": JSON.stringify({ name: "vine-context", version }),
    "/models/temporal-claims/model.yaml": modelYaml,
    "/models/temporal-claims/tools.yaml": toolsYaml,
    "/models/temporal-claims/instructions.md": instructions,
  });
  const saved = await persist(`vine-${profile}`, DATA);
  const me = loadIdentity(DATA);
  return { profile, version, saved_files: saved.files, name: me.name, fingerprint: fingerprint(me.publicKey), contexts: contexts() };
}

const contexts = (): string[] => (existsSync(`${DATA}/hosts`) ? readdirSync(`${DATA}/hosts`) : []);

async function start(name: string, ice?: Ice) {
  if (hosts.has(name)) return info(name);
  // Relate's OPFS database opens async and vine opens its store synchronously: so, first.
  await prepareStore(`${DATA}/graphs/${name}`, `vine-${profile}-${name}`.slice(0, 64), new URL("./relate_bg.wasm", self.location.href));
  const options: HostOptions = { dataDir: DATA, graph: name, idleSeconds: 0, signal: nostrSignaller, log: (m) => log(name, m) };
  if (ice?.servers) options.ice = Object.assign(() => ({ servers: ice.servers as never, ...(ice.policy ? { policy: ice.policy } : {}) }), {});
  const host = await Host.start(options);
  const local = await LocalHost.connect(host.socket);
  local.on("event", (e: { event: string; data: unknown }) => post({ event: e.event, data: { context: name, ...(e.data as object) } }));
  hosts.set(name, { host, local });
  return info(name);
}

const info = (name: string) => hosts.get(name)!.local.request("info");

async function join(p: { code: string; ice?: Ice }) {
  const me = loadIdentity(DATA);
  const started = performance.now();
  const welcome = await joinWithCode(parseCode(p.code), me, {
    signal: nostrSignaller,
    ice: p.ice?.servers ? Object.assign(() => ({ servers: p.ice!.servers as never, ...(p.ice!.policy ? { policy: p.ice!.policy } : {}) }), {}) : DEFAULT_STUN,
    about: { agent: "browser", platform: navigator.platform, vine: version },
    log: (m) => log("join", m),
  });
  hostDir(DATA, welcome.graph.name);
  if (!placeReplica(DATA, welcome.graph.name, welcome.graph, welcome.changes, me.publicKey)) throw new Error(`This browser already has a different context called '${welcome.graph.name}'.`);
  await start(welcome.graph.name, p.ice);
  return { context: welcome.graph.name, role: welcome.role, changes: welcome.changes.length, seconds: Math.round((performance.now() - started) / 100) / 10 };
}

const methods: Record<string, (p: any) => unknown> = {
  boot,
  contexts,
  create: (p: { name: string; ice?: Ice }) => start(p.name, p.ice),
  open: (p: { name: string; ice?: Ice }) => start(p.name, p.ice),
  join,
  // Anything the host answers on its local socket: call (a model tool), info, share, set_role, remove …
  request: (p: { context: string; method: string; params?: unknown }) => {
    const h = hosts.get(p.context);
    if (!h) throw new Error(`'${p.context}' is not open in this tab.`);
    return h.local.request(p.method, p.params);
  },
  stats: () => ({ ...counts }),
};

self.addEventListener("message", (e: MessageEvent<{ id: number; method: string; params?: unknown }>) => {
  // WebRTC lives on the page: what happens on a connection arrives here as a message too.
  if (fromPage(e.data as never)) return;
  const { id, method, params } = e.data;
  void (async () => {
    try {
      const f = methods[method];
      if (!f) throw new Error(`no method '${method}'`);
      post({ id, result: await f(params ?? {}) });
    } catch (err) {
      post({ id, error: String((err as Error)?.message ?? err) });
    }
  })();
});
