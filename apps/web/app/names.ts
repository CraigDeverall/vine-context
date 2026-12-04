// The name a browser starts with, and whether its person has chosen one yet.
// A new browser is given a first name from many places, never a fixed one: it
// is only a suggestion, and the page asks for their own before they use it.

/** First names from many languages and places, all valid display names (see NAME_RE). */
export const FIRST_NAMES = [
  "Aiko", "Amara", "Anika", "Aroha", "Ayesha", "Bea", "Carmen", "Chiara", "Dalia", "Elif",
  "Emeka", "Esi", "Farah", "Freya", "Hana", "Ines", "Ingrid", "Isla", "Jia", "Kalani",
  "Kavya", "Keira", "Laila", "Leilani", "Lucia", "Mai", "Malia", "Marta", "Mei", "Mira",
  "Nadia", "Nia", "Noor", "Olga", "Priya", "Rania", "Rosa", "Sakura", "Sana", "Sofia",
  "Tala", "Thandi", "Valentina", "Yara", "Zainab", "Zara", "Ahmed", "Alejandro", "Amir", "Anton",
  "Arjun", "Bilal", "Bruno", "Chen", "Dario", "Diego", "Emil", "Felipe", "Hamid", "Hiro",
  "Ibrahim", "Ivan", "Jonas", "Joon", "Kai", "Kenji", "Kofi", "Liam", "Luca", "Mateo",
  "Mikael", "Nikhil", "Omar", "Pablo", "Rafael", "Rangi", "Ravi", "Sami", "Tane", "Tariq",
  "Tomas", "Wei", "Yusuf", "Zeke", "Alex", "Ari", "Jordan", "Noa", "Quinn", "Robin",
];

/** A first name picked at random. `random` is for tests. */
export function randomFirstName(random: () => number = Math.random): string {
  return FIRST_NAMES[Math.floor(random() * FIRST_NAMES.length) % FIRST_NAMES.length]!;
}

/**
 * The name a new identity starts with: the one the person chose in this browser
 * if it is a valid name nobody in `taken` has, else a random first name nobody has.
 */
export function startingName(chosen: string | undefined, valid: (n: string) => boolean, taken: Iterable<string> = [], random: () => number = Math.random): string {
  const used = new Set(taken);
  const n = chosen?.trim();
  if (n && valid(n) && !used.has(n)) return n;
  const free = FIRST_NAMES.filter((f) => !used.has(f));
  return free.length ? free[Math.floor(random() * free.length) % free.length]! : randomFirstName(random);
}

/** The name the person chose (or kept) in this browser, for every profile: empty for a browser that had a name before it was asked. */
export const NAME_CHOSEN = "vine-name-chosen";

/**
 * Whether to ask for a name on this visit. A browser that used vine before this
 * question existed already has a name it knows and a pencil to change it: it is
 * not asked, and is remembered as having chosen.
 */
export function needsName(storage: Pick<Storage, "getItem" | "setItem">, usedBefore: boolean): boolean {
  if (storage.getItem(NAME_CHOSEN) !== null) return false;
  if (usedBefore) {
    storage.setItem(NAME_CHOSEN, "");
    return false;
  }
  return true;
}
