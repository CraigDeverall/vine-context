// Keeps the in-memory files (fs.ts) across reloads: every file under a folder,
// written to OPFS a moment after any of them changes. The files are small (a
// change log is a few hundred bytes per change), so writing them all is
// simpler and safer than tracking each.
//
// There are two slots, written in turn. A tab can be closed in the middle of
// a write, which would leave one slot cut short: the other still holds the
// save before it, and the newest slot that reads whole is the one used. The
// identity lives here, so losing it would lose who this browser is.
//
// The sync access handles are exclusive: a second tab on the same profile
// can't open them, which is also what stops two tabs writing one store.
//
// A third copy goes to IndexedDB. On 1 Dec 2026 both slot files were found
// missing three times, under a page that still held them open, with the cause
// not found (see README.md). IndexedDB is a different store in the browser,
// so the copy there is read when neither slot can be.
import { onChange, seed, snapshot } from "./fs.js";

interface SyncHandle {
  getSize(): number;
  read(b: Uint8Array, o: { at: number }): number;
  write(b: Uint8Array, o: { at: number }): number;
  truncate(n: number): void;
  flush(): void;
  close(): void;
}
interface Saved {
  seq: number;
  files: Record<string, string>;
}

export class InUse extends Error {}

const DB = "vine-saved";
const idb = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore("profiles");
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
/** The copy kept in IndexedDB, if there is one and it can be read. */
async function readCopy(name: string): Promise<Saved | undefined> {
  try {
    const db = await idb();
    const saved = await new Promise<Saved | undefined>((resolve, reject) => {
      const r = db.transaction("profiles").objectStore("profiles").get(name);
      r.onsuccess = () => resolve(r.result as Saved | undefined);
      r.onerror = () => reject(r.error);
    });
    db.close();
    return saved && Number.isSafeInteger(saved.seq) && saved.files && typeof saved.files === "object" ? saved : undefined;
  } catch {
    return undefined;
  }
}
/** Writes the copy. It never holds up or fails a save: the slots are the save. Resolves once it is written, or couldn't be. */
function writeCopy(name: string, saved: Saved): Promise<void> {
  return idb()
    .then(
      (db) =>
        new Promise<void>((resolve) => {
          const tx = db.transaction("profiles", "readwrite");
          tx.objectStore("profiles").put(saved, name);
          tx.oncomplete = tx.onerror = tx.onabort = () => (db.close(), resolve());
        }),
    )
    .catch(() => undefined);
}
/** Set by persist: writes what is in memory now over every saved copy. */
let everywhere: (() => Promise<void>) | undefined;
/**
 * Saves now, over both slots and the copy. An ordinary save leaves the save before it in the other
 * slot, which is right for a tab closed mid-write and wrong for something deleted: the slot that
 * was not written would still hold it (a deleted context's history and its group's secret).
 */
export const saveEverywhere = (): Promise<void> => everywhere?.() ?? Promise.resolve();
const MAX = 512 * 1024 * 1024;

function read(h: SyncHandle): Saved | undefined {
  try {
    const size = h.getSize();
    // A slot that was never written, was cut short, or that the browser can't size, holds nothing usable.
    if (!Number.isSafeInteger(size) || size <= 0 || size > MAX) return undefined;
    const raw = new Uint8Array(size);
    h.read(raw, { at: 0 });
    const saved = JSON.parse(new TextDecoder().decode(raw)) as Saved;
    return Number.isSafeInteger(saved.seq) && saved.files && typeof saved.files === "object" ? saved : undefined;
  } catch {
    return undefined;
  }
}

/** Loads what an earlier visit saved under `folder`, and saves it again whenever it changes. */
export async function persist(name: string, folder: string): Promise<{ files: number; slots_readable: number; from_copy: boolean }> {
  const root = await navigator.storage.getDirectory();
  const slots: SyncHandle[] = [];
  try {
    for (const slot of ["a", "b"]) {
      const file = await root.getFileHandle(`${name}.${slot}.json`, { create: true });
      slots.push(await (file as unknown as { createSyncAccessHandle(): Promise<SyncHandle> }).createSyncAccessHandle());
    }
  } catch (e) {
    for (const h of slots) h.close();
    throw new InUse(`This browser profile is already open in another tab (${(e as Error).message}).`);
  }

  const found = slots.map(read);
  const readable = found.filter(Boolean).length;
  // The newer of the two; the next save goes over the other.
  let latest = found[0] && (!found[1] || found[0].seq >= found[1].seq) ? 0 : found[1] ? 1 : -1;
  // Neither slot reads: the copy in IndexedDB, if this profile ever saved one.
  const copy = latest < 0 ? await readCopy(name) : undefined;
  let seq = latest < 0 ? (copy?.seq ?? 0) : found[latest]!.seq;
  const saved = latest < 0 ? (copy?.files ?? {}) : found[latest]!.files;
  seed(saved, "base64");

  let timer: ReturnType<typeof setTimeout> | undefined;
  const save = (): Promise<void> | undefined => {
    clearTimeout(timer);
    timer = undefined;
    const target = latest === 0 ? 1 : 0;
    const state: Saved = { seq: ++seq, files: snapshot(folder) };
    const raw = new TextEncoder().encode(JSON.stringify(state));
    const h = slots[target]!;
    // The other slot is the only good copy until this one is whole. So it becomes the latest only
    // once every byte is written: a write cut short (a full disk, a spent allowance) would otherwise
    // send the next save over the good copy, and leave neither readable.
    try {
      h.truncate(0);
      const written = h.write(raw, { at: 0 });
      h.flush();
      if (written !== raw.length) throw new Error(`${written} of ${raw.length} bytes were written`);
      latest = target;
      return writeCopy(name, state);
    } catch (e) {
      seq--;
      console.warn(`vine: couldn't save (${(e as Error).message}). The last save is kept, and this is tried again at the next change.`);
      return undefined;
    }
  };
  everywhere = async () => {
    for (let i = 0; i < slots.length; i++) {
      const copied = save();
      if (!copied) throw new Error("This browser couldn't save, so an earlier save may still hold what was removed. Try again.");
      await copied;
    }
  };
  onChange((path) => {
    if (path.startsWith(folder) && !timer) timer = setTimeout(() => void save(), 50);
  });
  // What was restored from the copy goes back into a slot at once, not at the next change.
  if (copy) void save();
  return { files: Object.keys(saved).length, slots_readable: readable, from_copy: Boolean(copy) };
}
