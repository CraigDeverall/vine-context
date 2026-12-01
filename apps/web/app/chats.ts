// The chats this browser has had with each context, kept in IndexedDB
// ("vine-chats") so they can be listed and reopened after the page is loaded
// again. A chat is what was on screen: the messages with the tool calls made
// for them, and the conversation as a model server takes it, so a reopened
// chat carries on where it stopped.
//
// It is kept as the claims are: in this browser, unencrypted, for this page's
// address only. No key or password is in it: a model server's key stays in
// the settings and is added to a request when it is made.
export interface SavedChat<M = unknown> {
  id: string;
  profile: string;
  context: string;
  /** The first thing the person said, cut short. */
  title: string;
  created: number;
  updated: number;
  messages: M[];
  /** The model server's side of the conversation (models/agent.ts). */
  wire: unknown[];
}
export type ChatSummary = Pick<SavedChat, "id" | "title" | "created" | "updated"> & { messages: number };

const DB = "vine-chats";
const STORE = "chats";
const open = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: "id" }).createIndex("by_context", ["profile", "context"]);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

/** One transaction on the chats, resolved with `f`'s request result once it has committed. */
async function tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const r = f(t.objectStore(STORE));
      t.oncomplete = () => resolve(r ? r.result : undefined);
      t.onerror = t.onabort = () => reject(t.error ?? new Error("The chat could not be saved in this browser."));
    });
  } finally {
    db.close();
  }
}

/** A context's chats, the most recently used first, without their messages. */
export async function listChats(profile: string, context: string): Promise<ChatSummary[]> {
  const all = (await tx<SavedChat[]>("readonly", (s) => s.index("by_context").getAll([profile, context]))) ?? [];
  return all.map((c) => ({ id: c.id, title: c.title, created: c.created, updated: c.updated, messages: c.messages.length })).sort((a, b) => b.updated - a.updated);
}

export const loadChat = <M>(id: string) => tx<SavedChat<M>>("readonly", (s) => s.get(id) as IDBRequest<SavedChat<M>>);

export const saveChat = (chat: SavedChat) => tx("readwrite", (s) => void s.put(chat));

export const deleteChat = (id: string) => tx("readwrite", (s) => void s.delete(id));

/** Removes every chat with a context: it was deleted from this browser. */
export const deleteChats = (profile: string, context: string) =>
  tx("readwrite", (s) => {
    const cursor = s.index("by_context").openKeyCursor(IDBKeyRange.only([profile, context]));
    cursor.onsuccess = () => {
      const c = cursor.result;
      if (!c) return;
      s.delete(c.primaryKey);
      c.continue();
    };
  });
