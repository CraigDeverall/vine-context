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
}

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
  try {
    await new Promise<void>((resolve) => {
      const done = () => resolve();
      const timer = setTimeout(done, timeoutMs);
      pc.addEventListener("icecandidate", (e) => {
        const type = e.candidate?.type;
        const ms = Math.round(performance.now() - t0);
        if (type === "srflx" && !out.address.ok) out.address = { ok: true, ms };
        if (type === "relay" && out.relay && !out.relay.ok) out.relay = { ok: true, ms };
        // Everything asked for has answered, or the browser has finished looking.
        if (!e.candidate || (out.address.ok && (!out.relay || out.relay.ok))) {
          clearTimeout(timer);
          done();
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
  return out;
}
