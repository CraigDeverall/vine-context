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
  return { type: "object", properties, required };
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

  for (let i = 0; i <= (o.maxSteps ?? 8); i++) {
    // No temperature and no token limit: the newer hosted models take only their defaults, and a local server has its own.
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...(o.apiKey ? { authorization: `Bearer ${o.apiKey}` } : {}) },
      body: JSON.stringify({ model: o.model, messages: [{ role: "system", content: o.system }, ...wire], tools }),
    });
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
    if (!calls.length) return { reply: String(message.content ?? "").trim(), steps };

    for (const c of calls) {
      const t0 = performance.now();
      const step: AgentStep = { tool: String(c.function?.name ?? ""), args: {}, ms: 0 };
      try {
        step.args = JSON.parse(c.function?.arguments || "{}");
        if (!o.tools.some((t) => t.name === step.tool)) throw new Error(`There is no tool called ${step.tool}.`);
        step.result = await o.call(step.tool, step.args);
      } catch (e) {
        // The model is told what went wrong, as an agent is, and can try again.
        step.error = String((e as Error)?.message ?? e);
      }
      step.ms = Math.round(performance.now() - t0);
      steps.push(step);
      o.onStep?.(step);
      const content = step.error ? `Error: ${step.error}` : JSON.stringify(step.result ?? null);
      wire.push({ role: "tool", tool_call_id: c.id, content: content.length > RESULT_CHARS ? `${content.slice(0, RESULT_CHARS)}… (cut short)` : content });
    }
  }
  return { reply: "I stopped there: that took more steps than I'm allowed in one turn.", steps };
}

/** Keeps a conversation to its most recent turns, cutting only where a person's message starts one. */
export function trimWire(wire: Wire, keep = 24): void {
  if (wire.length <= keep) return;
  let from = wire.length - keep;
  while (from < wire.length && wire[from]!.role !== "user") from++;
  wire.splice(0, from);
}
