// The name a browser starts with, and whether its person has chosen one yet.
// A new browser is given a silly name, an animal with a word that starts with
// the same letter (Zany Zebra), never a fixed one: it is only a suggestion, and
// the page asks for their own before they use it. Being silly, it can't be
// mistaken for a real person in the context (Craig, 5 Dec 2026).

/** Cheerful words, by first letter: each letter here has animals below. */
export const ADJECTIVES: Record<string, readonly string[]> = {
  A: ["Agile", "Amazing", "Artful", "Awesome"],
  B: ["Bashful", "Bouncy", "Brave", "Bubbly"],
  C: ["Cheeky", "Clever", "Cosmic", "Curious"],
  D: ["Dapper", "Daring", "Dizzy", "Dreamy"],
  E: ["Eager", "Electric", "Emotional", "Epic"],
  F: ["Fancy", "Fearless", "Fluffy", "Funky"],
  G: ["Gentle", "Giddy", "Glorious", "Groovy"],
  H: ["Happy", "Hasty", "Heroic", "Hungry"],
  I: ["Icy", "Inky", "Itchy"],
  J: ["Jazzy", "Jolly", "Jumpy"],
  K: ["Kind", "Kooky", "Knobbly"],
  L: ["Lanky", "Lively", "Lucky", "Lumpy"],
  M: ["Majestic", "Merry", "Mighty", "Mysterious"],
  N: ["Nifty", "Nimble", "Noble", "Nosy"],
  O: ["Odd", "Optimistic", "Outrageous"],
  P: ["Peppy", "Perky", "Plucky", "Puzzled"],
  Q: ["Quirky", "Quiet", "Quick"],
  R: ["Radiant", "Rowdy", "Rusty", "Rumbly"],
  S: ["Sassy", "Sleepy", "Snazzy", "Sparkly"],
  T: ["Tidy", "Timid", "Tiny", "Twirly"],
  U: ["Unruffled", "Upbeat", "Unusual"],
  V: ["Valiant", "Velvety", "Vivid"],
  W: ["Wacky", "Wiggly", "Wise", "Witty"],
  Y: ["Yappy", "Yawning", "Youthful"],
  Z: ["Zany", "Zappy", "Zesty", "Zippy"],
};

/** Animals, by first letter. */
export const ANIMALS: Record<string, readonly string[]> = {
  A: ["Aardvark", "Albatross", "Alpaca", "Axolotl"],
  B: ["Badger", "Bat", "Beaver", "Bison"],
  C: ["Capybara", "Chameleon", "Cheetah", "Crab"],
  D: ["Dingo", "Dolphin", "Donkey", "Duck"],
  E: ["Eagle", "Eel", "Elephant", "Emu"],
  F: ["Falcon", "Ferret", "Flamingo", "Fox"],
  G: ["Gecko", "Gibbon", "Giraffe", "Goose"],
  H: ["Hamster", "Hedgehog", "Hippo", "Hyena"],
  I: ["Ibis", "Iguana", "Impala"],
  J: ["Jackal", "Jaguar", "Jellyfish"],
  K: ["Kakapo", "Kangaroo", "Kiwi", "Koala"],
  L: ["Lemur", "Llama", "Lobster", "Lynx"],
  M: ["Manatee", "Meerkat", "Mole", "Moose"],
  N: ["Narwhal", "Newt", "Nightingale"],
  O: ["Octopus", "Otter", "Owl"],
  P: ["Panda", "Pelican", "Penguin", "Platypus"],
  Q: ["Quail", "Quokka", "Quoll"],
  R: ["Rabbit", "Raccoon", "Reindeer", "Rhino"],
  S: ["Seal", "Sloth", "Squid", "Swan"],
  T: ["Tapir", "Tiger", "Toucan", "Tuatara"],
  U: ["Umbrellabird", "Urchin", "Uakari"],
  V: ["Vicuna", "Viper", "Vulture"],
  W: ["Walrus", "Weka", "Wombat", "Wolf"],
  Y: ["Yak", "Yellowhammer"],
  Z: ["Zebra", "Zebu", "Zorilla"],
};

/** Every silly name there is: each word with each animal of its letter. */
export const SILLY_NAMES: readonly string[] = Object.keys(ADJECTIVES).flatMap((l) => ADJECTIVES[l]!.flatMap((a) => (ANIMALS[l] ?? []).map((b) => `${a} ${b}`)));
const SILLY = new Set(SILLY_NAMES);

/** Whether a name is one of the silly names, said whole rather than by its first word. */
export const isSillyName = (name: string) => SILLY.has(name);

/** A silly name picked at random: a letter first, so each letter is as likely. `random` is for tests. */
export function randomSillyName(random: () => number = Math.random): string {
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(random() * xs.length) % xs.length]!;
  const letter = pick(Object.keys(ADJECTIVES));
  return `${pick(ADJECTIVES[letter]!)} ${pick(ANIMALS[letter]!)}`;
}

/**
 * The name a new identity starts with: the one the person chose in this browser
 * if it is a valid name nobody in `taken` has, else a random silly name nobody has.
 */
export function startingName(chosen: string | undefined, valid: (n: string) => boolean, taken: Iterable<string> = [], random: () => number = Math.random): string {
  const used = new Set(taken);
  const n = chosen?.trim();
  if (n && valid(n) && !used.has(n)) return n;
  for (let i = 0; i < 20; i++) {
    const s = randomSillyName(random);
    if (!used.has(s)) return s;
  }
  return SILLY_NAMES.find((s) => !used.has(s)) ?? randomSillyName(random);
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
