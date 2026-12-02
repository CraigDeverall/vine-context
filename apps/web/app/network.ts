// How this browser reaches other members: the STUN servers that tell it its
// own address, and an optional TURN relay for networks that block direct
// links. The setting is kept in this browser (localStorage, "vine-ice") in
// the shape vine's host takes, and the worker reads it when the page starts.
import { toRtcServer } from "../platform/rtc-direct.js";

/** The same two vine uses everywhere (src/p2p/ice.ts). */
export const DEFAULT_STUN = ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"];

export interface TurnServer {
  hostname: string;
  port: number;
  username?: string;
  password?: string;
  /** "TurnUdp" (the usual), "TurnTcp" or "TurnTls". */
  relayType?: string;
}
export interface Ice {
  servers?: (string | TurnServer)[];
  policy?: "all" | "relay";
}

const KEY = "vine-ice";

export function readIce(): Ice | undefined {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "null") ?? undefined;
  } catch {
    return undefined;
  }
}

/** The relay in a saved setting, if it has one. */
export const turnOf = (ice: Ice | undefined): TurnServer | undefined => ice?.servers?.find((s): s is TurnServer => typeof s !== "string");

/** Saves a relay (with the usual STUN servers before it), or with none removes the setting. */
export function saveIce(turn: TurnServer | undefined, relayOnly: boolean): Ice | undefined {
  if (!turn) {
    localStorage.removeItem(KEY);
    return undefined;
  }
  const ice: Ice = { servers: [...DEFAULT_STUN, turn], ...(relayOnly ? { policy: "relay" } : {}) };
  localStorage.setItem(KEY, JSON.stringify(ice));
  return ice;
}

export interface Reach {
  ok: boolean;
  /** Milliseconds until it answered. */
  ms?: number;
}
export interface ConnectionCheck {
  /** A STUN server told this browser its public address. */
  address: Reach;
  /** The relay gave this browser an address to be reached at. Absent when no relay is set. */
  relay?: Reach;
  /**
   * The network gave this browser a different public address for each server it asked (a
   * symmetric NAT): the address a member is told is not the one their traffic would arrive at,
   * so a direct link only works with members on the same local network.
   */
  strict?: boolean;
}

/** One public address a STUN server reported, as the browser's candidate gives it. */
export interface PublicAddress {
  address: string | null;
  port: number | null;
  protocol?: string | null;
  /** The local address and port it was seen from. A browser that hides local addresses gives "0.0.0.0" and 0, or nothing. */
  relatedAddress?: string | null;
  relatedPort?: number | null;
}

/**
 * Whether the public addresses the STUN servers reported show a network that changes the
 * address by destination. Each server is asked from the same local port, so on an ordinary
 * network they all report one address and port; two different ones for one local port mean
 * the network picks a new one for each place the browser talks to.
 *
 * Addresses are compared within one local port. A browser that hides local addresses asks
 * from one port per address family, so there the family stands in for it.
 */
export function addressVaries(found: PublicAddress[]): boolean {
  const seen = new Map<string, string>();
  for (const c of found) {
    if (!c.address || !c.port) continue;
    const family = c.address.includes(":") ? "v6" : "v4";
    const from = c.relatedPort ? `${c.relatedAddress}:${c.relatedPort}` : family;
    const base = `${c.protocol ?? "udp"} ${from}`;
    const mapped = `${c.address}:${c.port}`;
    const before = seen.get(base);
    if (before !== undefined && before !== mapped) return true;
    seen.set(base, mapped);
  }
  return false;
}

/**
 * After everything asked for has answered, how long to wait for the second STUN server: its answer is
 * what shows a strict network. On an ordinary network it never comes as a candidate of its own (the
 * browser drops an address it already has), so the check takes this long there. A first lookup of the
 * second server's name has been seen to take over a second.
 */
const SECOND_ANSWER_MS = 2500;

/**
 * Asks the servers what a real link would ask them, without linking to anyone: the browser
 * gathers its candidate addresses, and a "srflx" one means STUN answered, a "relay" one that
 * the TURN server accepted the name and password.
 */
export async function checkConnection(ice: Ice | undefined, timeoutMs = 6000): Promise<ConnectionCheck> {
  const servers = ice?.servers?.length ? ice.servers : DEFAULT_STUN;
  const hasRelay = Boolean(turnOf(ice));
  const out: ConnectionCheck = { address: { ok: false }, ...(hasRelay ? { relay: { ok: false } } : {}) };
  if (typeof RTCPeerConnection !== "function") return out;
  let pc: RTCPeerConnection;
  try {
    pc = new RTCPeerConnection({ iceServers: servers.map(toRtcServer) });
  } catch {
    // The browser refused the relay as it is set (no name or password, for one): the relay
    // stays "no answer", and the address is still looked up without it.
    pc = new RTCPeerConnection({ iceServers: DEFAULT_STUN.map(toRtcServer) });
  }
  const t0 = performance.now();
  const found: PublicAddress[] = [];
  try {
    await new Promise<void>((resolve) => {
      const done = () => resolve();
      const timer = setTimeout(done, timeoutMs);
      let waiting: ReturnType<typeof setTimeout> | undefined;
      pc.addEventListener("icecandidate", (e) => {
        const type = e.candidate?.type;
        const ms = Math.round(performance.now() - t0);
        if (type === "srflx") found.push(e.candidate!);
        if (type === "srflx" && !out.address.ok) out.address = { ok: true, ms };
        if (type === "relay" && out.relay && !out.relay.ok) out.relay = { ok: true, ms };
        // The browser has finished looking.
        if (!e.candidate) {
          clearTimeout(timer);
          clearTimeout(waiting);
          done();
        }
        // Everything asked for has answered: a moment more, for the other STUN server.
        else if (out.address.ok && (!out.relay || out.relay.ok)) {
          // Two different answers already say all the check is waiting to learn.
          if (addressVaries(found)) {
            clearTimeout(timer);
            clearTimeout(waiting);
            done();
          } else waiting ??= setTimeout(() => (clearTimeout(timer), done()), SECOND_ANSWER_MS);
        }
      });
      pc.createDataChannel("check");
      void pc
        .createOffer()
        .then((o) => pc.setLocalDescription(o))
        .catch(done);
    });
  } finally {
    pc.close();
  }
  if (addressVaries(found)) out.strict = true;
  return out;
}
