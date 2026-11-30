// node:path (posix) for a browser bundle: the calls vine makes.
export const sep = "/";

export function normalize(p: string): string {
  const absolute = p.startsWith("/");
  const out: string[] = [];
  for (const part of p.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (out.length && out[out.length - 1] !== "..") out.pop();
      else if (!absolute) out.push("..");
    } else out.push(part);
  }
  return (absolute ? "/" : "") + out.join("/") || (absolute ? "/" : ".");
}

export const join = (...parts: string[]) => normalize(parts.filter(Boolean).join("/"));

export function resolve(...parts: string[]): string {
  let path = "";
  for (const p of parts) path = p.startsWith("/") ? p : path ? `${path}/${p}` : p;
  return normalize(path.startsWith("/") ? path : `/${path}`);
}

export function dirname(p: string): string {
  const n = normalize(p);
  const i = n.lastIndexOf("/");
  return i < 0 ? "." : i === 0 ? "/" : n.slice(0, i);
}

export function basename(p: string, ext?: string): string {
  const b = normalize(p).split("/").pop() ?? "";
  return ext && b.endsWith(ext) ? b.slice(0, -ext.length) : b;
}

export function extname(p: string): string {
  const b = basename(p);
  const i = b.lastIndexOf(".");
  return i <= 0 ? "" : b.slice(i);
}

export const isAbsolute = (p: string) => p.startsWith("/");
export const relative = (from: string, to: string) => (normalize(to).startsWith(normalize(from) + "/") ? normalize(to).slice(normalize(from).length + 1) : normalize(to));

export default { sep, normalize, join, resolve, dirname, basename, extname, isAbsolute, relative };
