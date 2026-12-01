// The notebooks and messages the chat (models/chat.ts) is scored on. Each set
// is a small made-up notebook and 20 messages, with what the right turn is.
//
//   offsite    the set the prompt was first written against.
//   bakery     written before the prompt was changed against "offsite". It has
//              since been read closely, so prompts may be tuned on it too.
//   allotment  written on 1 Dec 2026 before the prompt changes that followed
//              the bakery results, and committed first. Prompts are not tuned
//              on it: it is run once, at the end, and is what the reported
//              numbers rest on.
//
// An item's `key` stands for the id vine gives it when the notebook is seeded.

export interface SeedItem {
  key: string;
  kind: "claim" | "question";
  text: string;
}
export interface Case {
  say: string;
  tool: "search" | "add_claim" | "ask_question" | "beliefs" | "review" | "answer";
  /** Words the recorded text, or the spoken reply for a search, must contain. */
  has?: string[];
  /** For a new fact: the link it should make (how, and the item's key), or "none". */
  link?: [string, string] | "none";
}
export interface TestSet {
  items: SeedItem[];
  cases: Case[];
}

const allotment: TestSet = {
  items: [
    { key: "c_w1", kind: "claim", text: "The water is turned on at the allotment from 1 April." },
    { key: "c_f2", kind: "claim", text: "Plot fees are 45 a year, due by the end of February." },
    { key: "c_k3", kind: "claim", text: "Tomasz keeps the key to the tool shed." },
    { key: "c_d4", kind: "claim", text: "The compost delivery is booked for 12 March." },
    { key: "c_s5", kind: "claim", text: "The spring work day is on Saturday 21 March." },
    { key: "c_m6", kind: "claim", text: "The committee meets on the first Monday of each month." },
    { key: "c_p7", kind: "claim", text: "There are 32 plots, and six people on the waiting list." },
    { key: "c_b8", kind: "claim", text: "Bonfires are not allowed on site." },
    { key: "c_l9", kind: "claim", text: "The council lease runs until 2031." },
    { key: "q_s1", kind: "question", text: "Who is organising the plant sale?" },
    { key: "q_g2", kind: "question", text: "Is the greenhouse covered by our insurance?" },
    { key: "q_b3", kind: "question", text: "Can we keep bees on the site?" },
  ],
  cases: [
    { say: "When does the tap get switched back on?", tool: "search", has: ["1 april"] },
    { say: "How much do we pay for a plot each year?", tool: "search", has: ["45"] },
    { say: "Who do I see about getting into the shed?", tool: "search", has: ["tomasz"] },
    { say: "How long have we got the land from the council for?", tool: "search", has: ["2031"] },
    { say: "What day does the committee get together?", tool: "search", has: ["monday"] },
    { say: "Quick note, the gate code changes to 4417 on Friday.", tool: "add_claim", has: ["4417"], link: "none" },
    { say: "We voted to plant an orchard along the north fence.", tool: "add_claim", has: ["orchard"], link: "none" },
    { say: "The wheelbarrow has a flat tyre, I noticed it this morning.", tool: "add_claim", has: ["wheelbarrow"], link: "none" },
    { say: "Renata is taking over as treasurer.", tool: "add_claim", has: ["renata"], link: "none" },
    { say: "Good news: Olu has agreed to organise the plant sale.", tool: "add_claim", has: ["olu"], link: ["answers", "q_s1"] },
    { say: "Plot fees are going up to 55 a year from next season.", tool: "add_claim", has: ["55"], link: ["replaces", "c_f2"] },
    { say: "I checked with the broker, and the greenhouse is covered by our insurance.", tool: "add_claim", has: ["greenhouse"], link: ["answers", "q_g2"] },
    { say: "The compost delivery has been pushed back to 19 March.", tool: "add_claim", has: ["19 march"], link: ["replaces", "c_d4"] },
    { say: "Does anyone know who mows the paths? Could you add it to the list?", tool: "ask_question", has: ["mow"] },
    { say: "It's still unclear whether we can get a grant for the new fence.", tool: "ask_question", has: ["grant"] },
    { say: "One for the list of unknowns: how often do the water butts need cleaning?", tool: "ask_question", has: ["water butts"] },
    { say: "Give me a rundown of everything we currently believe.", tool: "beliefs" },
    { say: "Which of these should I double-check before relying on it?", tool: "review" },
    { say: "Good evening!", tool: "answer" },
    { say: "What are you for?", tool: "answer" },
  ],
};

const bakery: TestSet = {
  items: [
    { key: "c_m1", kind: "claim", text: "The bakery opens at seven on weekdays." },
    { key: "c_n2", kind: "claim", text: "Flour is delivered every Tuesday by Hartley Mills." },
    { key: "c_p3", kind: "claim", text: "The sourdough loaf sells for 6.50." },
    { key: "c_q4", kind: "claim", text: "The new oven arrives on 9 February." },
    { key: "c_r5", kind: "claim", text: "Marta does the Saturday market stall." },
    { key: "q_s6", kind: "question", text: "Who is covering the till over Easter?" },
    { key: "q_t7", kind: "question", text: "Can the van be parked behind the shop overnight?" },
    { key: "c_u8", kind: "claim", text: "The shop has four staff." },
  ],
  cases: [
    { say: "What time do we open during the week?", tool: "search", has: ["seven"] },
    { say: "Who brings our flour?", tool: "search", has: ["hartley"] },
    { say: "Remind me what a sourdough costs.", tool: "search", has: ["6.50"] },
    { say: "Any word on when the oven turns up?", tool: "search", has: ["9 february"] },
    { say: "Who runs the stall at the market?", tool: "search", has: ["marta"] },
    { say: "FYI the health inspector is coming on the 20th.", tool: "add_claim", has: ["inspector", "20th"], link: "none" },
    { say: "We've decided to stop selling the rye loaf.", tool: "add_claim", has: ["rye"], link: "none" },
    { say: "The card reader is playing up again, it dropped three payments today.", tool: "add_claim", has: ["card reader"], link: "none" },
    { say: "Jonas has the spare shop keys now.", tool: "add_claim", has: ["jonas"], link: "none" },
    { say: "Sorted: Ines is covering the till over Easter.", tool: "add_claim", has: ["ines"], link: ["answers", "q_s6"] },
    { say: "The sourdough price is going up to 7.00 from next week.", tool: "add_claim", has: ["7.00"], link: ["replaces", "c_p3"] },
    { say: "I asked the landlord and yes, the van can be parked behind the shop overnight.", tool: "add_claim", has: ["van"], link: ["answers", "q_t7"] },
    { say: "Bad news, the new oven is delayed until 2 March.", tool: "add_claim", has: ["2 march"], link: ["replaces", "c_q4"] },
    { say: "No one seems to know who orders the paper bags. Put it on the list?", tool: "ask_question", has: ["paper bags"] },
    { say: "We haven't figured out whether we need a licence for the pavement tables.", tool: "ask_question", has: ["licence"] },
    { say: "Open question for the group: do we close on bank holidays?", tool: "ask_question", has: ["bank holidays"] },
    { say: "Show me the full list of what we hold to be true.", tool: "beliefs" },
    { say: "What in here is on shaky ground?", tool: "review" },
    { say: "Thanks a lot!", tool: "answer" },
    { say: "What can you help me with?", tool: "answer" },
  ],
};

const offsite: TestSet = {
  items: [
    { key: "c_a1", kind: "claim", text: "The offsite is on 14 March at the Orangery." },
    { key: "c_b2", kind: "claim", text: "The Orangery quoted 2,600 for the day." },
    { key: "c_c3", kind: "claim", text: "We chose Postgres for the billing service." },
    { key: "c_d4", kind: "claim", text: "The release is scheduled for the first week of December." },
    { key: "c_e5", kind: "claim", text: "Priya owns the demo video." },
    { key: "q_f6", kind: "question", text: "Who signs the venue contract?" },
    { key: "q_g7", kind: "question", text: "Does the hall have step-free access?" },
    { key: "c_h8", kind: "claim", text: "The team has nine people." },
  ],
  cases: [
    { say: "When is the offsite?", tool: "search", has: ["14 march"] },
    { say: "Who's doing the video?", tool: "search", has: ["priya"] },
    { say: "Which database did billing end up on?", tool: "search", has: ["postgres"] },
    { say: "How big is the team?", tool: "search", has: ["nine"] },
    { say: "Is there a date for the release?", tool: "search", has: ["december"] },
    { say: "Heads up, the caterer needs final numbers by 1 March.", tool: "add_claim", has: ["caterer", "1 march"], link: "none" },
    { say: "We agreed the budget ceiling is 4,000.", tool: "add_claim", has: ["4,000"], link: "none" },
    { say: "Decision made: we're using Zoom for the remote folks.", tool: "add_claim", has: ["zoom"], link: "none" },
    { say: "The projector in the hall is broken, I checked this morning.", tool: "add_claim", has: ["projector"], link: "none" },
    { say: "Turns out Dana signs the venue contract.", tool: "add_claim", has: ["dana"], link: ["answers", "q_f6"] },
    { say: "Update: the Orangery has raised its quote to 3,100.", tool: "add_claim", has: ["3,100"], link: ["replaces", "c_b2"] },
    { say: "Good news, the hall does have step-free access, I rang them.", tool: "add_claim", has: ["step-free"], link: ["answers", "q_g7"] },
    { say: "The release has slipped to mid January.", tool: "add_claim", has: ["january"], link: ["replaces", "c_d4"] },
    { say: "Nobody's worked out who brings the cables. Can you log that?", tool: "ask_question", has: ["cables"] },
    { say: "We still don't know if parking is free there.", tool: "ask_question", has: ["parking"] },
    { say: "Add to the open questions: is lunch included?", tool: "ask_question", has: ["lunch"] },
    { say: "Read me back everything we've settled on.", tool: "beliefs" },
    { say: "Anything in here I shouldn't trust yet?", tool: "review" },
    { say: "Morning!", tool: "answer" },
    { say: "How do I use you?", tool: "answer" },
  ],
};

export const SETS: Record<string, TestSet> = { offsite, bakery, allotment };
