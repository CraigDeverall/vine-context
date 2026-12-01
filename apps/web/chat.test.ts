// The chat's naming step, and the line under a progress bar. From the repo root:
//   npx vitest run --config apps/web/vitest.config.ts
import { describe, expect, it } from "vitest";
import { tidyNote } from "./app/progress-note.js";
import { FIRST_PERSON, turn } from "./models/chat.js";
import type { Ask, ChatProvider } from "./models/provider.js";

/** A model that answers each step from a script, and keeps what it was asked. */
function scripted(answers: Record<string, unknown>): ChatProvider & { asked: Ask[] } {
  const asked: Ask[] = [];
  return {
    label: "scripted",
    asked,
    prepare: async () => undefined,
    complete: async (a) => {
      asked.push(a);
      const step = a.user.startsWith("Person: ") ? "name" : a.user.startsWith("New fact: ") ? "link" : "kind";
      return JSON.stringify(answers[step]);
    },
  };
}
const empty = { search: async () => [] };

describe("a recorded text that says I", () => {
  it("is found by its first-person words, and not by words that only contain them", () => {
    for (const s of ["I am excited about Christmas!", "I'm on my way", "The landlord told me.", "It is mine", "my bike"]) expect(FIRST_PERSON.test(s), s).toBe(true);
    for (const s of ["The meeting is in Miami.", "Maya has the meter key.", "We renew in June.", "Is the deposit refundable?", "The time is 3pm"]) expect(FIRST_PERSON.test(s), s).toBe(false);
  });

  it("names the person when their name is known", async () => {
    const model = scripted({ kind: { kind: "keep it as a fact", text: "I am excited about Christmas!" }, name: { text: "Craig is excited about Christmas!" } });
    const t = await turn(model, "I am excited about Christmas!", empty, { name: "Craig" });
    expect(t.tool).toBe("add_claim");
    expect(t.args.text).toBe("Craig is excited about Christmas!");
    expect(model.asked.at(-1)!.user).toBe("Person: Craig\nSentence: I am excited about Christmas!");
  });

  it("names the person in a question too", async () => {
    const model = scripted({ kind: { kind: "add it to the open questions", text: "When do I get my deposit back?" }, name: { text: "When does Craig get the deposit back?" } });
    expect((await turn(model, "No idea when I get my deposit back", empty, { name: "Craig" })).args.text).toBe("When does Craig get the deposit back?");
  });

  it("is left alone with no name, and when there is no I in it", async () => {
    const noName = scripted({ kind: { kind: "keep it as a fact", text: "I am excited." } });
    expect((await turn(noName, "I am excited.", empty)).args.text).toBe("I am excited.");
    expect(noName.asked).toHaveLength(1);
    const noI = scripted({ kind: { kind: "keep it as a fact", text: "The lease ends on 30 June." } });
    expect((await turn(noI, "The lease ends on 30 June.", empty, { name: "Craig" })).args.text).toBe("The lease ends on 30 June.");
    expect(noI.asked).toHaveLength(1);
  });

  it("keeps the person's words when the rewrite doesn't name them or isn't JSON", async () => {
    const wrong = scripted({ kind: { kind: "keep it as a fact", text: "I am excited." }, name: { text: "Someone is excited." } });
    expect((await turn(wrong, "I am excited.", empty, { name: "Craig" })).args.text).toBe("I am excited.");
    const half = scripted({ kind: { kind: "keep it as a fact", text: "I'm on my way." }, name: { text: "Craig is on my way." } });
    expect((await turn(half, "I'm on my way.", empty, { name: "Craig" })).args.text).toBe("I'm on my way.");
    const broken = scripted({ kind: { kind: "keep it as a fact", text: "I am excited." }, name: undefined });
    expect((await turn(broken, "I am excited.", empty, { name: "Craig" })).args.text).toBe("I am excited.");
  });
});

describe("the line under a progress bar", () => {
  it("says a WebLLM download in a few facts", () => {
    expect(tidyNote("Fetching param cache[9/11]: 370MB fetched. 91% completed, 36 secs elapsed. It can take a while when we first visit a page to populate the cache. Later refreshes will become faster.")).toBe("Downloading: part 9 of 11 · 370 MB · 36 s");
    expect(tidyNote("Loading model from cache[3/11]: 1204MB loaded. 40% completed, 2 secs elapsed.")).toBe("Loading from this browser: part 3 of 11 · 1.2 GB · 2 s");
  });
  it("leaves anything else as it came", () => {
    expect(tidyNote("Finish loading on WebGPU - apple")).toBe("Finish loading on WebGPU - apple");
    expect(tidyNote("The server answered.")).toBe("The server answered.");
  });
});
