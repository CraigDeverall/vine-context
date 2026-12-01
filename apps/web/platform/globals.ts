// what Node gives every module and a browser doesn't. Imported first.
import { Buffer } from "buffer";

// The browser Buffer has no "base64url", which vine uses for every key, signature and code.
const B = Buffer as any;
const realFrom = B.from.bind(B);
B.from = (v: unknown, enc?: string, ...rest: unknown[]) =>
  typeof v === "string" && enc === "base64url" ? realFrom(v.replace(/-/g, "+").replace(/_/g, "/"), "base64") : realFrom(v, enc, ...rest);
const realToString = B.prototype.toString;
B.prototype.toString = function (enc?: string, ...rest: unknown[]) {
  if (enc === "base64url") return realToString.call(this, "base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return realToString.call(this, enc, ...rest);
};

const g = globalThis as any;
g.Buffer ??= Buffer;
g.process ??= { env: {}, platform: "browser", versions: {}, argv: [], cwd: () => "/" };
g.setImmediate ??= (f: () => void) => setTimeout(f, 0);

// Node's timers are objects with unref(); vine calls it so a timer never keeps a process alive.
for (const name of ["setTimeout", "setInterval"] as const) {
  const real = g[name].bind(g);
  g[name] = (...args: unknown[]) => Object.assign(new Number(real(...args)), { unref() {}, ref() {} });
}
for (const name of ["clearTimeout", "clearInterval"] as const) {
  const real = g[name].bind(g);
  g[name] = (t: unknown) => real(t === undefined || t === null ? t : Number(t));
}
