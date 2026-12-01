// node:net for a browser worker. A vine host listens on a local socket and its
// sessions connect to it; in a browser both ends are in one worker, so a
// "socket" here is a pair of objects that hand each other what is written.
// The host and its client code (src/host) run as they are.
import { EventEmitter } from "events";

const servers = new Map<string, Server>();

export class Socket extends EventEmitter {
  destroyed = false;
  peer: Socket | undefined;

  write(data: string | Uint8Array): boolean {
    const peer = this.peer;
    if (this.destroyed || !peer) return false;
    queueMicrotask(() => !peer.destroyed && peer.emit("data", data));
    return true;
  }
  end(): this {
    return this.destroy();
  }
  destroy(): this {
    if (this.destroyed) return this;
    this.destroyed = true;
    const peer = this.peer;
    queueMicrotask(() => {
      this.emit("close");
      peer?.destroy();
    });
    return this;
  }
  setEncoding(): this {
    return this;
  }
  unref(): this {
    return this;
  }
  ref(): this {
    return this;
  }
}

export class Server extends EventEmitter {
  private path: string | undefined;
  private sockets = new Set<Socket>();
  constructor(private onConnection?: (s: Socket) => void) {
    super();
  }
  listen(path: string, done?: () => void): this {
    if (servers.has(path)) {
      queueMicrotask(() => this.emit("error", Object.assign(new Error(`EADDRINUSE: ${path}`), { code: "EADDRINUSE" })));
      return this;
    }
    this.path = path;
    servers.set(path, this);
    queueMicrotask(() => done?.());
    return this;
  }
  accept(theirs: Socket) {
    const mine = new Socket();
    mine.peer = theirs;
    theirs.peer = mine;
    this.sockets.add(mine);
    mine.once("close", () => this.sockets.delete(mine));
    this.onConnection?.(mine);
    this.emit("connection", mine);
  }
  close(done?: (e?: Error) => void): this {
    if (this.path) servers.delete(this.path);
    for (const s of this.sockets) s.destroy();
    queueMicrotask(() => {
      this.emit("close");
      done?.();
    });
    return this;
  }
  unref(): this {
    return this;
  }
}

export function createServer(onConnection?: (s: Socket) => void): Server {
  return new Server(onConnection);
}

export function createConnection(path: string): Socket {
  const s = new Socket();
  queueMicrotask(() => {
    const server = servers.get(path);
    if (!server) return void s.emit("error", Object.assign(new Error(`ECONNREFUSED: ${path}`), { code: "ECONNREFUSED" }));
    server.accept(s);
    s.emit("connect");
  });
  return s;
}

export default { createServer, createConnection, Socket, Server };
