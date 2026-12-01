// node-datachannel's API (the part vine's mesh, invites and join code use)
// over the browser's RTCPeerConnection. Browsers only offer WebRTC on a page,
// not in a worker, so this runs on the page: rtc-page.ts drives it for the
// worker, where vine and platform/datachannel.ts are.
//
// node-datachannel negotiates by itself when a data channel is made and reads
// descriptions synchronously; the browser does neither. So this makes the
// offer (or the answer) itself and keeps the last descriptions to hand back.

type Sdp = { sdp: string; type: string };
/** How long to wait for candidates before sending the description with those found so far. */
const GATHER_MS = 2500;
type IceServer = string | { hostname: string; port: number; username?: string; password?: string; relayType?: string };

export function toRtcServer(s: IceServer): RTCIceServer {
  if (typeof s === "string") {
    // node-datachannel takes a TURN server as turn:user:password@host:port; a browser wants the name and password apart.
    const m = /^(turns?):([^:@]+):([^@]+)@(.+)$/i.exec(s);
    return m ? { urls: `${m[1]}:${m[4]}`, username: decodeURIComponent(m[2]!), credential: decodeURIComponent(m[3]!) } : { urls: s };
  }
  const scheme = s.relayType === "TurnTls" ? "turns" : "turn";
  const transport = s.relayType === "TurnTcp" || s.relayType === "TurnTls" ? "?transport=tcp" : "";
  return { urls: `${scheme}:${s.hostname}:${s.port}${transport}`, username: s.username, credential: s.password };
}

export class DataChannel {
  private open = false;
  private queued: string[] = [];
  private message: ((m: string) => void)[] = [];
  private closed: (() => void)[] = [];
  private error: ((e: string) => void)[] = [];
  private opened: (() => void)[] = [];

  constructor(readonly dc: RTCDataChannel) {
    this.open = dc.readyState === "open";
    dc.addEventListener("open", () => {
      this.open = true;
      for (const m of this.queued.splice(0)) dc.send(m);
      for (const f of this.opened) f();
    });
    dc.addEventListener("message", (e) => this.message.forEach((f) => f(typeof e.data === "string" ? e.data : "")));
    dc.addEventListener("close", () => {
      this.open = false;
      this.closed.forEach((f) => f());
    });
    dc.addEventListener("error", (e) => this.error.forEach((f) => f(String((e as RTCErrorEvent).error?.message ?? "error"))));
  }
  onOpen(f: () => void) {
    if (this.open) f();
    else this.opened.push(f);
  }
  onMessage(f: (m: string) => void) {
    this.message.push(f);
  }
  onClosed(f: () => void) {
    this.closed.push(f);
  }
  onError(f: (e: string) => void) {
    this.error.push(f);
  }
  isOpen() {
    return this.open;
  }
  sendMessage(m: string) {
    this.dc.send(m);
    return true;
  }
  getLabel() {
    return this.dc.label;
  }
  close() {
    this.dc.close();
  }
}

export class PeerConnection {
  readonly pc: RTCPeerConnection;
  private local: Sdp | undefined;
  private remote: Sdp | undefined;
  private gathering = "new";
  private state: ((s: string) => void)[] = [];
  private gather: ((s: string) => void)[] = [];
  private channel: ((dc: DataChannel) => void)[] = [];
  private candidate: ((c: string, mid: string) => void)[] = [];
  private description: ((sdp: string, type: string) => void)[] = [];

  constructor(
    readonly name: string,
    config: { iceServers?: IceServer[]; iceTransportPolicy?: "all" | "relay" } = {},
  ) {
    this.pc = new RTCPeerConnection({ iceServers: (config.iceServers ?? []).map(toRtcServer), iceTransportPolicy: config.iceTransportPolicy });
    this.pc.addEventListener("connectionstatechange", () => this.state.forEach((f) => f(this.pc.connectionState)));
    this.pc.addEventListener("icegatheringstatechange", () => {
      if (this.pc.iceGatheringState === "complete") this.gathered();
      else if (this.gathering !== "complete") this.gather.forEach((f) => f((this.gathering = this.pc.iceGatheringState)));
    });
    this.pc.addEventListener("icecandidate", (e) => e.candidate && this.candidate.forEach((f) => f(e.candidate!.candidate, e.candidate!.sdpMid ?? "0")));
    this.pc.addEventListener("datachannel", (e) => this.channel.forEach((f) => f(new DataChannel(e.channel))));
  }

  /**
   * Gathering is over: the description now holds the candidates, which is what vine sends.
   * A browser can take ten seconds or more to say "complete" when one STUN server is slow,
   * so this is also called GATHER_MS after the description is set, with what there is by then.
   */
  private gathered() {
    if (this.gathering === "complete") return;
    this.gathering = "complete";
    if (this.pc.localDescription) this.local = { sdp: this.pc.localDescription.sdp, type: this.pc.localDescription.type };
    this.gather.forEach((f) => f("complete"));
  }

  private async describe(make: () => Promise<RTCSessionDescriptionInit>) {
    const d = await make();
    await this.pc.setLocalDescription(d);
    setTimeout(() => this.gathered(), GATHER_MS);
    this.local = { sdp: this.pc.localDescription!.sdp, type: this.pc.localDescription!.type };
    this.description.forEach((f) => f(this.local!.sdp, this.local!.type));
  }

  createDataChannel(label: string): DataChannel {
    const dc = new DataChannel(this.pc.createDataChannel(label));
    // As node-datachannel does: the first channel starts the offer.
    if (!this.local) void this.describe(() => this.pc.createOffer());
    return dc;
  }

  setRemoteDescription(sdp: string, type: string): void {
    this.remote = { sdp, type };
    void this.pc.setRemoteDescription({ sdp, type: type as RTCSdpType }).then(() => {
      if (type === "offer") return this.describe(() => this.pc.createAnswer());
    });
  }
  addRemoteCandidate(candidate: string, mid: string): void {
    void this.pc.addIceCandidate({ candidate, sdpMid: mid });
  }

  localDescription(): Sdp | null {
    return this.local ?? null;
  }
  remoteDescription(): Sdp | null {
    return this.remote ?? null;
  }
  gatheringState(): string {
    return this.gathering;
  }
  /** The kinds of the two candidates the connection settled on ("host", "srflx", "relay"), once connected. */
  async selectedPair(): Promise<{ local: { type: string }; remote: { type: string } } | null> {
    const stats = await this.pc.getStats();
    let pair: any;
    stats.forEach((r: any) => {
      if (r.type === "transport" && r.selectedCandidatePairId) pair = stats.get(r.selectedCandidatePairId) ?? pair;
      if (!pair && r.type === "candidate-pair" && r.nominated && r.state === "succeeded") pair = r;
    });
    const kind = (id: string) => String((stats.get(id) as any)?.candidateType ?? "");
    return pair ? { local: { type: kind(pair.localCandidateId) }, remote: { type: kind(pair.remoteCandidateId) } } : null;
  }
  onStateChange(f: (s: string) => void) {
    this.state.push(f);
  }
  onGatheringStateChange(f: (s: string) => void) {
    this.gather.push(f);
  }
  onDataChannel(f: (dc: DataChannel) => void) {
    this.channel.push(f);
  }
  onLocalCandidate(f: (c: string, mid: string) => void) {
    this.candidate.push(f);
  }
  onLocalDescription(f: (sdp: string, type: string) => void) {
    this.description.push(f);
  }
  close() {
    this.pc.close();
  }
}

export default { PeerConnection, DataChannel };
