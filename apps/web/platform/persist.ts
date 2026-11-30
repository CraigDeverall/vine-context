// Keeps the in-memory files (fs.ts) across reloads: one OPFS file holding
// every file under a folder, rewritten a moment after any of them changes.
// The files are small (a change log is a few hundred bytes per change), so
// writing them all is simpler and safer than tracking each.
//
// The sync access handle is exclusive: a second tab on the same profile can't
// open it, which is also what stops two tabs writing one store.
import { onChange, seed, snapshot } from "./fs.js";

interface SyncHandle {
  getSize(): number;
  read(b: Uint8Array, o: { at: number }): number;
  write(b: Uint8Array, o: { at: number }): number;
  truncate(n: number): void;
  flush(): void;
  close(): void;
}

export class InUse extends Error {}

/** Loads what an earlier visit saved under `folder`, and saves it again whenever it changes. */
export async function persist(name: string, folder: string): Promise<{ files: number }> {
  const root = await navigator.storage.getDirectory();
  const file = await root.getFileHandle(`${name}.json`, { create: true });
  let handle: SyncHandle;
  try {
    handle = await (file as unknown as { createSyncAccessHandle(): Promise<SyncHandle> }).createSyncAccessHandle();
  } catch (e) {
    throw new InUse(`This browser profile is already open in another tab (${(e as Error).message}).`);
  }

  let saved: Record<string, string> = {};
  const size = handle.getSize();
  if (size) {
    const raw = new Uint8Array(size);
    handle.read(raw, { at: 0 });
    try {
      saved = JSON.parse(new TextDecoder().decode(raw));
    } catch {
      // a write cut short: start from nothing; the context comes back from its other members
    }
  }
  seed(saved, "base64");

  let timer: ReturnType<typeof setTimeout> | undefined;
  const save = () => {
    timer = undefined;
    const raw = new TextEncoder().encode(JSON.stringify(snapshot(folder)));
    handle.truncate(0);
    handle.write(raw, { at: 0 });
    handle.flush();
  };
  onChange((path) => {
    if (path.startsWith(folder) && !timer) timer = setTimeout(save, 50);
  });
  return { files: Object.keys(saved).length };
}
