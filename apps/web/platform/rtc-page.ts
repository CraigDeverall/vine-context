// The page's half of WebRTC for the worker: it makes the real connections
// (rtc-direct.ts) as the worker asks (platform/datachannel.ts), and reports
// back what happens on them.
import type { RtcCommand, RtcEvent } from "./datachannel.js";
import { DataChannel, PeerConnection } from "./rtc-direct.js";

/** Handles the worker's WebRTC messages. Returns a function to pass each worker message to: true if it was one. */
export function serveRtc(worker: Worker): (m: unknown) => boolean {
  const connections = new Map<number, PeerConnection>();
  const channels = new Map<number, DataChannel>();
  // Channels the other end opens are numbered here, downwards, apart from the worker's own.
  let nextIncoming = -1;
  const tell = (e: RtcEvent) => worker.postMessage(e);

  const watch = (id: number, dc: DataChannel) => {
    channels.set(id, dc);
    dc.onOpen(() => tell({ rtc: "open", dc: id }));
    dc.onMessage((data) => tell({ rtc: "message", dc: id, data }));
    dc.onClosed(() => {
      channels.delete(id);
      tell({ rtc: "closed", dc: id });
    });
    dc.onError((error) => tell({ rtc: "error", dc: id, error }));
  };

  return (raw) => {
    const m = raw as RtcCommand;
    if (!m || typeof m.rtc !== "string") return false;
    switch (m.rtc) {
      case "new": {
        const pc = new PeerConnection(`pc-${m.pc}`, m.config as never);
        connections.set(m.pc, pc);
        pc.onStateChange((state) => {
          tell({ rtc: "state", pc: m.pc, state });
          if (state === "connected") void pc.selectedPair().then((pair) => tell({ rtc: "pair", pc: m.pc, pair }));
          if (state === "closed" || state === "failed") connections.delete(m.pc);
        });
        pc.onLocalDescription((sdp, type) => tell({ rtc: "local", pc: m.pc, local: { sdp, type } }));
        pc.onGatheringStateChange((state) => tell({ rtc: "gathering", pc: m.pc, state, local: pc.localDescription() ?? undefined }));
        pc.onLocalCandidate((candidate, mid) => tell({ rtc: "local-candidate", pc: m.pc, candidate, mid }));
        pc.onDataChannel((dc) => {
          const id = nextIncoming--;
          tell({ rtc: "incoming", pc: m.pc, dc: id, label: dc.getLabel(), open: dc.isOpen() });
          watch(id, dc);
        });
        break;
      }
      case "channel": {
        const pc = connections.get(m.pc);
        if (pc) watch(m.dc, pc.createDataChannel(m.label));
        break;
      }
      case "remote":
        connections.get(m.pc)?.setRemoteDescription(m.sdp, m.type);
        break;
      case "candidate":
        connections.get(m.pc)?.addRemoteCandidate(m.candidate, m.mid);
        break;
      case "send": {
        const dc = channels.get(m.dc);
        if (dc?.isOpen()) dc.sendMessage(m.data);
        break;
      }
      case "close-channel":
        channels.get(m.dc)?.close();
        break;
      case "close":
        connections.get(m.pc)?.close();
        connections.delete(m.pc);
        break;
    }
    return true;
  };
}
