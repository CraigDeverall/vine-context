// What the page remembers about each context between visits, beside the
// context itself: the tab that was open and the chat that was open (its id;
// the chats themselves are in IndexedDB, chats.ts). Kept in localStorage per
// profile ("vine-view-<profile>"), as { context: { tab, chat } }. Nothing secret
// goes here: keys and passwords stay where settings.ts and network.ts keep
// them, and the identity and each group's secret in the worker's saved files.
interface View {
  tab?: string;
  /** The chat that was open, or null for a new one that has nothing in it yet. */
  chat?: string | null;
}

const key = (profile: string) => `vine-view-${profile}`;
/** The key the last open context is kept under (main.tsx). */
export const lastKey = (profile: string) => `vine-context-${profile}`;

function load(profile: string): Record<string, View> {
  try {
    const all = JSON.parse(localStorage.getItem(key(profile)) ?? "null");
    return all && typeof all === "object" ? all : {};
  } catch {
    return {};
  }
}

export const viewOf = (profile: string, context: string): View => load(profile)[context] ?? {};

export function saveView(profile: string, context: string, view: View): void {
  const all = load(profile);
  all[context] = { ...all[context], ...view };
  localStorage.setItem(key(profile), JSON.stringify(all));
}

/** Drops everything the page kept about a context that was deleted from this browser. */
export function forgetView(profile: string, context: string): void {
  const all = load(profile);
  delete all[context];
  if (Object.keys(all).length) localStorage.setItem(key(profile), JSON.stringify(all));
  else localStorage.removeItem(key(profile));
  if (localStorage.getItem(lastKey(profile)) === context) localStorage.removeItem(lastKey(profile));
}
