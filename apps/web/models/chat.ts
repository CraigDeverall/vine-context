// One chat turn, cut into decisions a small model can make one at a time.
// The page does everything that isn't a judgement: searching, and limiting
// ids to real ones.
//
//   1. What kind of message is this?   (one of six, plus its text)
//   2. For a new fact: the page searches for related items and asks whether it
//      answers, replaces or supports one of them.   (one item or none)
//   3. For a question: the page searches, and the model answers from the results.
//
// The model never writes to the context. It says what it would do, and the
// page makes the tool call, so a wrong guess is one undo away (vine holds a
// write for ten seconds before it leaves this browser).
import type { ChatProvider, Row } from "./provider.js";

export interface Item {
  id: string;
  kind: "claim" | "question";
  text: string;
}
export interface Notebook {
  search(query: string): Promise<Item[]>;
}
export type Tool = "search" | "add_claim" | "ask_question" | "beliefs" | "review" | "answer";
/** What a turn decided: the tool call to make, and what to say back. */
export interface Turn {
  tool: Tool;
  args: Row;
  reply?: string;
  /** What was found, for a search. */
  found?: Item[];
  /** The model calls made, with their time. */
  steps: { step: string; ms: number; raw: string }[];
}

const KINDS = {
  "asks what the group knows": "search",
  "states a fact or decision to keep": "add_claim",
  "raises something nobody knows yet": "ask_question",
  "wants the whole list of beliefs": "beliefs",
  "wants to know what is shaky or needs checking": "review",
  "small talk or a question about you": "answer",
} as const;
type Kind = keyof typeof KINDS;

const KIND_PROMPT = `You are the assistant in a group's shared notebook. The group records what it knows as claims, and what it still needs to find out as open questions.

Decide what kind of message the person sent, and write its text.

Kinds:
- "asks what the group knows": they ask YOU about a topic. Text: a short search query.
- "states a fact or decision to keep": they tell you something that is true or decided. Text: that fact as one full sentence that stands alone, without "note that" or "record this".
- "raises something nobody knows yet": they say nobody knows, or ask for it to be put on the list. Text: the question.
- "wants the whole list of beliefs": they ask to see everything the group believes. Text: empty.
- "wants to know what is shaky or needs checking": they ask what to double-check or not to trust. Text: empty.
- "small talk or a question about you": thanks, greetings, or asking what you can do. Text: a short friendly reply.`;
const KIND_EXAMPLES: [string, { kind: Kind; text: string }][] = [
  ["Do we know when the lease ends?", { kind: "asks what the group knows", text: "lease end date" }],
  ["Just so you know, the lease ends on 30 June.", { kind: "states a fact or decision to keep", text: "The lease ends on 30 June." }],
  ["No idea who holds the spare key. Can we put that on the list?", { kind: "raises something nobody knows yet", text: "Who holds the spare key?" }],
  ["Who is our landlord?", { kind: "asks what the group knows", text: "landlord" }],
  ["List all our current beliefs.", { kind: "wants the whole list of beliefs", text: "" }],
  ["Which of our claims look weak?", { kind: "wants to know what is shaky or needs checking", text: "" }],
  ["It's settled, we renew for two years.", { kind: "states a fact or decision to keep", text: "We renew the lease for two years." }],
  ["Cheers!", { kind: "small talk or a question about you", text: "You're welcome." }],
];

// A first, coarser decision for small models: what the message does. See README.md for what it bought.
const STAGE_PROMPT = `You are the assistant in a group's shared notebook. Say what the person's message DOES. Pick one:

- "tells": it states something as true or decided (a fact, an update, a decision, news). It is a statement, not a request.
- "asks": it asks a question that the notebook's contents might answer.
- "unknown": it says nobody knows something, or asks for something to be added to the list of open questions.
- "other": anything else: a greeting, thanks, a question about you, or a request to list everything or to show what is doubtful.`;
const STAGE_EXAMPLES: [string, Row][] = [
  ["The person says: Just so you know, the lease ends on 30 June.", { does: "tells" }],
  ["The person says: Do we know when the lease ends?", { does: "asks" }],
  ["The person says: No idea who holds the spare key. Can we put that on the list?", { does: "unknown" }],
  ["The person says: Cheers!", { does: "other" }],
  ["The person says: It's settled, we renew for two years.", { does: "tells" }],
  ["The person says: List all our current beliefs.", { does: "other" }],
  ["The person says: Who is our landlord?", { does: "asks" }],
  ["The person says: The boiler failed its inspection yesterday.", { does: "tells" }],
];
const STAGE_KINDS: Record<string, Kind[]> = {
  tells: ["states a fact or decision to keep"],
  asks: ["asks what the group knows"],
  unknown: ["raises something nobody knows yet"],
  other: ["wants the whole list of beliefs", "wants to know what is shaky or needs checking", "small talk or a question about you"],
};

const LINK_PROMPT = `The person told the group a NEW FACT. Below are items already in the group's notebook. Decide whether the new fact relates to ONE of them:

- "answers": the item is an open question and the new fact answers it.
- "replaces": the item is an older claim about the same thing and the new fact is the up-to-date version of it.
- "supports": the item is a claim and the new fact is evidence for it.
- "none": the new fact is about something else. Most new facts are "none".

Pick the item by its number, or 0 for none.`;
const LINK_EXAMPLES: [string, Row][] = [
  ["New fact: The lease ends on 30 June.\nItems:\n1. (question) When does the lease end?\n2. (claim) The rent is 1,200 a month.", { how: "answers", item: 1 }],
  ["New fact: The rent has gone up to 1,350 a month.\nItems:\n1. (question) When does the lease end?\n2. (claim) The rent is 1,200 a month.", { how: "replaces", item: 2 }],
  ["New fact: The kitchen tap is dripping.\nItems:\n1. (claim) The rent is 1,200 a month.\n2. (question) Who holds the spare key?", { how: "none", item: 0 }],
  ["New fact: The landlord confirmed the boiler passed its inspection.\nItems:\n1. (claim) The flat is safe to live in.", { how: "supports", item: 1 }],
];

const ANSWER_PROMPT = `Answer the person's question in one or two short sentences, using ONLY the notebook items given. If the items don't answer it, say the notebook doesn't have that yet. Don't add anything that isn't in the items.`;

/** How the first step is put to the model. The defaults are what scored best on prompts the loop was not tuned on. */
export interface TurnOptions {
  /** Put "The person says: " before the message. */
  frame?: boolean;
  /** Decide first what the message does (tells, asks, unknown, other), then which kind. One more model call. */
  staged?: boolean;
  /** Have the model say in a few words what the message does before it names the kind. */
  reason?: boolean;
}

const REASONS: Record<Kind, string> = {
  "asks what the group knows": "It is a question for the notebook to answer.",
  "states a fact or decision to keep": "It is a statement: it tells us something that is true or decided.",
  "raises something nobody knows yet": "It says nobody knows this and wants it listed.",
  "wants the whole list of beliefs": "It asks to see everything.",
  "wants to know what is shaky or needs checking": "It asks what is doubtful.",
  "small talk or a question about you": "It is a greeting, thanks, or about the assistant.",
};

async function ask(model: ChatProvider, steps: Turn["steps"], step: string, a: Parameters<ChatProvider["complete"]>[0]): Promise<string> {
  const t0 = performance.now();
  const raw = await model.complete(a);
  steps.push({ step, ms: Math.round(performance.now() - t0), raw: raw.slice(0, 300) });
  return raw;
}

export async function turn(model: ChatProvider, say: string, notebook: Notebook, o: TurnOptions = {}): Promise<Turn> {
  const steps: Turn["steps"] = [];
  const framed = (s: string) => (o.frame || o.staged ? `The person says: ${s}` : s);
  let kinds = Object.keys(KINDS) as Kind[];
  if (o.staged) {
    const schema = { type: "object", properties: { does: { enum: Object.keys(STAGE_KINDS) } }, required: ["does"], additionalProperties: false };
    const stage = JSON.parse(await ask(model, steps, "does", { system: STAGE_PROMPT, examples: STAGE_EXAMPLES, user: framed(say), schema, maxTokens: 20 })) as { does: string };
    kinds = STAGE_KINDS[stage.does] ?? kinds;
  }
  // With `reason`, the reason comes first in the reply, so the kind is chosen after it is written.
  const kindSchema = {
    type: "object",
    properties: { ...(o.reason ? { reason: { type: "string" } } : {}), kind: { enum: kinds }, text: { type: "string" } },
    required: [...(o.reason ? ["reason"] : []), "kind", "text"],
    additionalProperties: false,
  };
  const examples = KIND_EXAMPLES.filter(([, a]) => kinds.includes(a.kind)).map(([u, a]) => [framed(u), o.reason ? { reason: REASONS[a.kind], ...a } : a] as [string, Row]);
  const system = KIND_PROMPT + (o.reason ? "\n\nFirst give the reason in a few words: what the message does." : "");
  const k = JSON.parse(await ask(model, steps, "kind", { system, examples, user: framed(say), schema: kindSchema, maxTokens: o.reason ? 160 : 120 })) as { kind: Kind; text: string };
  const tool = KINDS[k.kind] ?? "answer";

  if (tool === "beliefs" || tool === "review") return { tool, args: {}, steps };
  if (tool === "answer") return { tool, args: { text: k.text }, reply: k.text, steps };
  if (tool === "ask_question") return { tool, args: { text: k.text }, steps };

  if (tool === "search") {
    const found = await notebook.search(`${k.text} ${say}`);
    const items = found.map((f, i) => `${i + 1}. (${f.kind}) ${f.text}`).join("\n") || "(nothing found)";
    const reply = await ask(model, steps, "answer", { system: ANSWER_PROMPT, user: `Notebook items:\n${items}\n\nQuestion: ${say}`, maxTokens: 100 });
    return { tool, args: { query: k.text }, reply: reply.trim(), found, steps };
  }

  // A new fact: is it the answer to, the newer version of, or evidence for, something already there?
  const related = (await notebook.search(k.text)).slice(0, 4);
  const args: Row = { text: k.text };
  if (related.length) {
    const linkSchema = { type: "object", properties: { how: { enum: ["none", "answers", "replaces", "supports"] }, item: { enum: related.map((_, i) => i + 1).concat(0) } }, required: ["how", "item"], additionalProperties: false };
    const user = `New fact: ${k.text}\nItems:\n${related.map((f, i) => `${i + 1}. (${f.kind}) ${f.text}`).join("\n")}`;
    const l = JSON.parse(await ask(model, steps, "link", { system: LINK_PROMPT, examples: LINK_EXAMPLES, user, schema: linkSchema, maxTokens: 40 })) as { how: string; item: number };
    const target = related[l.item - 1];
    // The page holds the line the model can't cross: only a question can be answered, only a claim replaced or supported.
    if (target && l.how !== "none" && (l.how === "answers") === (target.kind === "question")) args[l.how] = [target.id];
  }
  return { tool, args, found: related, steps };
}
