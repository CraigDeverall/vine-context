// Chat as an agent: the model is given vine's own tools and chooses among
// them itself, over as many steps as it needs, the way an agent does with
// the vine-context plugin in a terminal. This is for a model that can do
// that: one behind a server that speaks OpenAI's chat API with tools (a
// hosted model, or a capable local one). The small models that run in the
// browser can't choose among nineteen tools reliably, so they keep the loop
// in chat.ts, which asks them one small thing at a time.
//
// The model never touches the store. It names a tool and its arguments, and
// the page makes the call (`call`), as the MCP server does for an agent.

export type Row = Record<string, any>;

/** A tool as the context's host describes it (`describe`): its inputs are in the model's own form. */
export interface ToolSpec {
  name: string;
  title: string;
  description: string;
  kind: "read" | "write";
  input?: Record<string, Row>;
}
export interface AgentStep {
  tool: string;
  args: Row;
  result?: unknown;
  error?: string;
  /** Keys the model sent that the tool doesn't take: left out of the call, and the model is told. */
  ignored?: string[];
  ms: number;
}
export interface AgentTurn {
  reply: string;
  steps: AgentStep[];
}
/** The conversation so far, in the form the server takes. The caller keeps it between turns. */
export type Wire = Row[];

/** The server can't take tools (or this model can't): the caller falls back to the loop in chat.ts. */
export class NoTools extends Error {}

/** A tool's inputs as a JSON schema. */
export function toSchema(input: Record<string, Row> = {}): Row {
  const properties: Row = {};
  const required: string[] = [];
  for (const [name, f] of Object.entries(input)) {
    const d = f.description ? { description: String(f.description) } : {};
    let p: Row;
    if (f.type === "id") p = { type: "string", description: `${f.description ?? "An id"} (copied exactly from a tool result, such as c_… or q_…)` };
    else if (f.type === "array") p = { type: "array", items: { type: "string" }, ...d };
    else if (f.type === "integer") p = { type: "integer", ...(f.min !== undefined ? { minimum: f.min } : {}), ...(f.max !== undefined ? { maximum: f.max } : {}), ...d };
    else if (f.type === "enum") p = { type: "string", enum: f.values, ...d };
    else if (f.type === "boolean") p = { type: "boolean", ...d };
    else if (f.type === "datetime") p = { type: "string", description: `${f.description ?? "A moment"} (ISO 8601, such as 2026-12-01T09:00:00Z)` };
    else if (f.type === "date") p = { type: "string", description: `${f.description ?? "A day"} (YYYY-MM-DD)` };
    else p = { type: "string", ...(f.max_length ? { maxLength: f.max_length } : {}), ...d };
    properties[name] = p;
    if (f.required) required.push(name);
  }
  // Says to the model that these are the only inputs. Not OpenAI's `strict: true`: that wants every input
  // required (optional ones as nullable), which local servers often refuse, so a stray key is also dropped
  // before the call (`agentTurn`).
  return { type: "object", properties, required, additionalProperties: false };
}

/** Splits a model's arguments into those the tool takes and the names of those it doesn't. */
export function knownArgs(tool: ToolSpec, args: Row): { args: Row; ignored: string[] } {
  const takes = tool.input ?? {};
  const kept: Row = {};
  const ignored: string[] = [];
  for (const [k, v] of Object.entries(args ?? {})) {
    if (Object.hasOwn(takes, k)) kept[k] = v;
    else ignored.push(k);
  }
  return { args: kept, ignored };
}

export interface AgentOptions {
  baseUrl: string;
  model: string;
  apiKey?: string;
  /** Who the model is and what it is for: the context, the guide, what a session's hooks would say. */
  system: string;
  tools: ToolSpec[];
  /** Makes a tool call and returns its result. */
  call(tool: string, args: Row): Promise<unknown>;
  /** Hears each step as it finishes, so the page can show work in progress. */
  onStep?(step: AgentStep): void;
  /** Stops a model that keeps calling tools. */
  maxSteps?: number;
}

/** How much of a tool's result goes back to the model. A list of two hundred claims would crowd out everything else. */
const RESULT_CHARS = 6000;

/**
 * One turn: the person's message in, tool calls made as the model asks for them, its reply out.
 * `wire` is added to in place: pass the same one next turn and the model remembers this one.
 */
export async function agentTurn(o: AgentOptions, wire: Wire, say: string): Promise<AgentTurn> {
  const url = `${o.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const tools = o.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description.replace(/\s+/g, " ").trim(), parameters: toSchema(t.input) } }));
  const steps: AgentStep[] = [];
  wire.push({ role: "user", content: say });

  /** What the model said in words along the way (beside a tool call), kept in case its last message has none. */
  let said = "";
  const post = (body: Row) =>
    // No temperature and no token limit: the newer hosted models take only their defaults, and a local server has its own.
    fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...(o.apiKey ? { authorization: `Bearer ${o.apiKey}` } : {}) },
      body: JSON.stringify({ model: o.model, ...body }),
    });
  /**
   * The turn always ends in words. A model that stops after its tool calls with nothing to say (or runs out of
   * steps) is asked once more, with the tools turned off, to reply; failing that, the page says what was done.
   */
  const finish = async (): Promise<AgentTurn> => {
    try {
      const res = await post({ messages: [{ role: "system", content: `${o.system}\n\n${REPLY_NOW}` }, ...wire], tools, tool_choice: "none" });
      const message = res.ok ? ((await res.json()).choices?.[0]?.message as Row | undefined) : undefined;
      const text = String(message?.content ?? "").trim();
      if (text && !message?.tool_calls?.length) {
        wire.push({ role: "assistant", content: text });
        return { reply: text, steps };
      }
    } catch {
      // The server couldn't be asked again: the page says what was done instead.
    }
    const reply = said || describeSteps(steps);
    wire.push({ role: "assistant", content: reply });
    return { reply, steps };
  };

  for (let i = 0; i <= (o.maxSteps ?? 8); i++) {
    const res = await post({ messages: [{ role: "system", content: o.system }, ...wire], tools });
    if (!res.ok) {
      const text = (await res.text()).slice(0, 300);
      // Said before any tool ran: the server or the model doesn't do tools.
      if (!steps.length && [400, 404, 422, 501].includes(res.status) && /tool|function/i.test(text)) {
        wire.pop();
        throw new NoTools(text);
      }
      throw new Error(`${url} answered ${res.status}: ${text}`);
    }
    const message = (await res.json()).choices?.[0]?.message as Row | undefined;
    if (!message) throw new Error("The model server sent no reply.");
    const calls: Row[] = message.tool_calls ?? [];
    wire.push({ role: "assistant", content: message.content ?? "", ...(calls.length ? { tool_calls: calls } : {}) });
    const text = String(message.content ?? "").trim();
    if (!calls.length) {
      if (text) return { reply: text, steps };
      // Nothing said: the empty message is not kept, and the model is asked for its reply.
      wire.pop();
      return finish();
    }
    if (text) said = text;

    for (const c of calls) {
      const t0 = performance.now();
      const step: AgentStep = { tool: String(c.function?.name ?? ""), args: {}, ms: 0 };
      try {
        const parsed = JSON.parse(c.function?.arguments || "{}");
        step.args = parsed;
        const tool = o.tools.find((t) => t.name === step.tool);
        if (!tool) throw new Error(`There is no tool called ${step.tool}.`);
        // A model sometimes adds a key the tool doesn't take (recorded_by, say). The tool would refuse the whole
        // call for it, so the key is left out, and the result tells the model.
        const known = knownArgs(tool, parsed);
        step.args = known.args;
        if (known.ignored.length) step.ignored = known.ignored;
        step.result = await o.call(step.tool, step.args);
      } catch (e) {
        // The model is told what went wrong, as an agent is, and can try again.
        step.error = String((e as Error)?.message ?? e);
      }
      step.ms = Math.round(performance.now() - t0);
      steps.push(step);
      o.onStep?.(step);
      const note = step.ignored
        ? `Note: ${step.tool} doesn't take ${step.ignored.map((k) => `"${k}"`).join(", ")}, so ${step.ignored.length === 1 ? "it was" : "they were"} left out. It takes: ${Object.keys(o.tools.find((t) => t.name === step.tool)?.input ?? {}).join(", ") || "nothing"}.\n`
        : "";
      const content = note + (step.error ? `Error: ${step.error}` : JSON.stringify(step.result ?? null));
      wire.push({ role: "tool", tool_call_id: c.id, content: content.length > RESULT_CHARS ? `${content.slice(0, RESULT_CHARS)}… (cut short)` : content });
    }
  }
  return finish();
}

/** Said to a model that has finished its tool calls without a word for the person. */
const REPLY_NOW = "Your tool calls for this turn are done. Now reply to the person in plain words: answer what they said, and say in one short line what you recorded or found. Don't call any more tools.";

/** What a turn did, in a sentence, for when the model gave no reply of its own. */
export function describeSteps(steps: AgentStep[]): string {
  const ok = steps.filter((s) => !s.error);
  const text = (s: AgentStep) => String((s.args as Row)?.text ?? "").trim();
  const claims = ok.filter((s) => s.tool === "add_claim").map(text).filter(Boolean);
  const questions = ok.filter((s) => s.tool === "ask_question").map(text).filter(Boolean);
  const parts: string[] = [];
  if (claims.length) parts.push(claims.length === 1 ? `I recorded a claim: "${claims[0]}"` : `I recorded ${claims.length} claims.`);
  if (questions.length) parts.push(questions.length === 1 ? `I added a question: "${questions[0]}"` : `I added ${questions.length} questions.`);
  if (!parts.length && ok.some((s) => s.tool === "open_view")) parts.push("Here is the graph.");
  if (!parts.length && ok.length) parts.push("I looked in the context, but I have nothing to add to that.");
  if (steps.some((s) => s.error)) parts.push("Something I tried didn't work; the details are under this reply.");
  return parts.join(" ") || "I have nothing to add to that.";
}

/** Keeps a conversation to its most recent turns, cutting only where a person's message starts one. */
export function trimWire(wire: Wire, keep = 24): void {
  if (wire.length <= keep) return;
  let from = wire.length - keep;
  while (from < wire.length && wire[from]!.role !== "user") from++;
  wire.splice(0, from);
}
