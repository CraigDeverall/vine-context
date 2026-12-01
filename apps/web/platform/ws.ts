// the `ws` package's shape (what src/p2p/nostr.ts uses), over the
// browser's WebSocket. A browser can't send pings, and answers a relay's by
// itself, so `ping` reports the socket alive while it is open.
type Handler = (...args: any[]) => void;

export default class WS {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  private ws: WebSocket;
  private handlers = new Map<string, Set<Handler>>();

  constructor(url: string, _options?: unknown) {
    this.ws = new WebSocket(url);
    this.ws.addEventListener("open", () => this.emit("open"));
    this.ws.addEventListener("message", (e) => this.emit("message", e.data));
    this.ws.addEventListener("error", () => this.emit("error", new Error("websocket error")));
    this.ws.addEventListener("close", () => this.emit("close"));
  }
  private emit(event: string, ...args: unknown[]) {
    for (const h of [...(this.handlers.get(event) ?? [])]) h(...args);
  }
  get readyState() {
    return this.ws.readyState;
  }
  on(event: string, h: Handler) {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event)!.add(h);
    return this;
  }
  once(event: string, h: Handler) {
    const one: Handler = (...args) => {
      this.off(event, one);
      h(...args);
    };
    return this.on(event, one);
  }
  off(event: string, h: Handler) {
    this.handlers.get(event)?.delete(h);
    return this;
  }
  removeListener(event: string, h: Handler) {
    return this.off(event, h);
  }
  removeAllListeners(event?: string) {
    if (event) this.handlers.delete(event);
    else this.handlers.clear();
    return this;
  }
  send(data: string) {
    this.ws.send(data);
  }
  ping() {
    if (this.ws.readyState === WS.OPEN) queueMicrotask(() => this.emit("pong"));
  }
  close() {
    this.ws.close();
  }
  terminate() {
    this.ws.close();
  }
}
