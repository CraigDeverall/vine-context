// A free chat for a model that can't choose among vine's tools: the small
// models in the browser, and a server that turns tools down. The model
// replies to whatever the person says, as any chat does, and the context is
// plugged in around it the way the vine-context plugin's hooks plug it into
// Claude Code or Codex:
//
//   - Before the turn, the page searches the context for the message and
//     hands the model what bears on it, with the context's name and who is
//     talking (the plugin's SessionStart and UserPromptSubmit hooks).
//   - The page asks the model's measured one-step question first (chat.ts:
//     what does this message do?), so a reply to news acknowledges it
//     rather than answering a question nobody asked.
//   - After the turn, for a fact, a decision or an unknown, the page records
//     it (`capture`) and shows the receipt under the reply, where it can be
//     undone.
//
// A model behind a server that takes tools doesn't come here: it calls vine's
// tools itself (agent.ts).
import { bearing, type Item, type Notebook } from "./chat.js";
import type { ChatProvider } from "./provider.js";

export interface HarnessContext {
  /** The context's name. */
  context: string;
  /** What the context is for, when it says. */
  description?: string;
  /** Who is talking, as the context's members know them. */
  name?: string;
}
export type History = { role: "user" | "assistant"; content: string }[];

/** How many items the before-turn hook hands the model: a small model reads three well, and loses its way in six. */
const ITEMS = 4;
/** How much of the conversation goes back with each turn: a small model given more copies its own last reply. */
const HISTORY = 4;

/** The before-turn hook: what the context holds that bears on the message. */
export async function recall(notebook: Notebook, say: string): Promise<Item[]> {
  try {
    return bearing(await notebook.search(say), ITEMS);
  } catch {
    // A failed search leaves the reply to the model alone.
    return [];
  }
}

/** What the message does, as the measured first step said (chat.ts `classify`): it shapes the reply. */
export type Does = "tells" | "unknown" | "asks" | "other";
export const doesOf = (tool: string): Does => (tool === "add_claim" ? "tells" : tool === "ask_question" ? "unknown" : tool === "search" || tool === "beliefs" || tool === "review" ? "asks" : "other");

/** Who the model is, what it is plugged into, and what the context said about this message. */
export function harnessSystem(h: HarnessContext, items: Item[], does: Does = "other"): string {
  const lines = [
    `You are a helpful assistant${h.name ? `, talking with ${h.name}` : ""}. Answer whatever they ask or say, as a good chat assistant would: clearly and briefly, in a few sentences unless they ask for more.`,
    `This chat is connected to "${h.context}", a shared context in Vine Context: a group's notebook of claims (what the group believes) and open questions (what it still needs to find out).${h.description ? ` It is for: ${h.description}` : ""}`,
  ];
  if (items.length)
    lines.push(
      `What the shared context holds that may bear on the message:\n${items.map((i, n) => `${n + 1}. (${i.kind === "question" ? "open question" : "claim"}) ${i.text}`).join("\n")}`,
      "Use these when they bear on the message, and say that the group has recorded it. Don't add to them or guess what else the group knows.",
    );
  else lines.push("Nothing in the shared context bears on this message. If the person asks what the group knows about it, say the context doesn't have that yet.");
  if (does === "tells") lines.push("The person is telling you something new. Acknowledge it in a sentence or two, and mention a claim above only if it is about the same thing. Don't answer a question they didn't ask.");
  if (does === "unknown") lines.push("The person says something isn't known or settled yet. Acknowledge that in a sentence or two, and say what the context holds on it, if anything above bears on it.");
  lines.push(
    "Reply to the person's latest message only. Never repeat an earlier reply. If they tell you something (news, a fact, a decision), acknowledge it in a sentence or two, and add anything useful.",
    "Don't say you have recorded or saved anything: the page does that separately.",
  );
  return lines.join("\n\n");
}

/** One free reply, with the conversation so far and what the before-turn hook found. */
export async function freeReply(model: ChatProvider, h: HarnessContext, history: History, say: string, items: Item[], does: Does = "other"): Promise<string> {
  const text = await model.complete({ system: harnessSystem(h, items, does), history: history.slice(-HISTORY), user: say, maxTokens: 400 });
  return unlooped(text);
}

/**
 * A reply cut where it starts saying the same thing again. The smallest models can fall into a loop and fill
 * the reply with one line many times over (SmolLM2 360M, 4 Dec 2026: "(clarify) We've got the date and time."
 * 24 times); what came before the loop is the reply.
 */
export function unlooped(text: string): string {
  const parts = text.split(/(?<=[.!?])\s+|\n+/);
  const seen = new Set<string>();
  const kept: string[] = [];
  let looped = false;
  for (const part of parts) {
    // The same words under another list number are the same line.
    const key = part.replace(/^\s*(?:\d+[.)]|[-*•])\s*/, "").trim().toLowerCase();
    if (!key || /^\d+[.)]?$/.test(key)) continue;
    if (seen.has(key)) {
      looped = true;
      break;
    }
    seen.add(key);
    kept.push(part);
  }
  // Nothing was dropped: the reply is given as it was written, line breaks and all.
  if (!looped) return text.trim();
  return kept
    .join(" ")
    .replace(/^\s*1[.)]\s*/, "")
    .trim();
}
