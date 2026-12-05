// A turn with a model that chooses its own tools always ends in words. From the repo root:
//   npx vitest run --config apps/web/vitest.config.ts
import { afterEach, describe, expect, it, vi } from "vitest";
import { agentTurn, describeSteps, toSchema, type ToolSpec, type Wire } from "./models/agent.js";

const ADD: ToolSpec = {
  name: "add_claim",
  title: "Add a claim",
  description: "Record a claim",
  kind: "write",
  input: { text: { type: "string", required: true }, source: { type: "string" } },
} as unknown as ToolSpec;

/** A model server that answers each request from a script, and keeps the bodies it was sent. */
function server(answers: object[]) {
  const sent: any[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    const a = answers.shift();
    if (!a) return new Response("no more", { status: 500 });
    return new Response(JSON.stringify({ choices: [{ message: a }] }), { status: 200 });
  });
  return sent;
}

const call = { id: "c1", type: "function", function: { name: "add_claim", arguments: JSON.stringify({ text: "The demo is on Friday." }) } };
const opts = { baseUrl: "http://model", model: "m", system: "sys", tools: [ADD], call: async () => ({ id: "c_1" }) };

afterEach(() => vi.unstubAllGlobals());

describe("agentTurn", () => {
  it("asks for a reply, with tools off, when the model stops after its tool call with nothing to say", async () => {
    const sent = server([{ role: "assistant", content: "", tool_calls: [call] }, { role: "assistant", content: "" }, { role: "assistant", content: "Noted: the demo is on Friday." }]);
    const wire: Wire = [];
    const t = await agentTurn(opts, wire, "We demo on Friday");
    expect(t.reply).toBe("Noted: the demo is on Friday.");
    expect(sent).toHaveLength(3);
    expect(sent[2].tool_choice).toBe("none");
    // The empty message is not kept; the reply is.
    expect(wire.filter((m) => m.role === "assistant" && !m.tool_calls).map((m) => m.content)).toEqual(["Noted: the demo is on Friday."]);
  });

  it("says what was done when the model still says nothing", async () => {
    server([{ role: "assistant", content: null, tool_calls: [call] }, { role: "assistant", content: "" }, { role: "assistant", content: "" }]);
    const t = await agentTurn(opts, [], "We demo on Friday");
    expect(t.reply).toBe('I recorded a claim: "The demo is on Friday."');
  });

  it("says what was done when the server refuses the extra request", async () => {
    server([{ role: "assistant", content: "", tool_calls: [call] }, { role: "assistant", content: "" }]);
    const t = await agentTurn(opts, [], "We demo on Friday");
    expect(t.reply).toMatch(/^I recorded a claim/);
  });

  it("keeps a plain reply as it is, with no extra request", async () => {
    const sent = server([{ role: "assistant", content: "", tool_calls: [call] }, { role: "assistant", content: "Recorded." }]);
    const t = await agentTurn(opts, [], "We demo on Friday");
    expect(t.reply).toBe("Recorded.");
    expect(sent).toHaveLength(2);
  });
});

describe("tool inputs the model doesn't know", () => {
  it("tells the model a tool takes no other inputs", () => {
    expect(toSchema(ADD.input).additionalProperties).toBe(false);
  });

  it("leaves out a key the tool doesn't take, makes the call, and tells the model", async () => {
    // Seen from gpt-5.4-mini: add_claim with a recorded_by the tool doesn't take, which failed the whole call.
    const args = { text: "Amber Heron is testing the browser app.", source: "Amber Heron", recorded_by: "Amber Heron" };
    const stray = { id: "c1", type: "function", function: { name: "add_claim", arguments: JSON.stringify(args) } };
    const sent = server([{ role: "assistant", content: "", tool_calls: [stray] }, { role: "assistant", content: "Recorded." }]);
    const calls: [string, object][] = [];
    const t = await agentTurn({ ...opts, call: async (tool: string, a: object) => (calls.push([tool, a]), { id: "c_1" }) }, [], "I'm testing");
    expect(calls).toEqual([["add_claim", { text: args.text, source: "Amber Heron" }]]);
    expect(t.steps[0]).toMatchObject({ args: { text: args.text, source: "Amber Heron" }, ignored: ["recorded_by"], result: { id: "c_1" } });
    expect(t.steps[0]!.error).toBeUndefined();
    const result = sent[1].messages.find((m: any) => m.role === "tool").content as string;
    expect(result).toMatch(/doesn't take "recorded_by".*It takes: text, source\./);
    expect(result).toContain('{"id":"c_1"}');
  });
});

describe("describeSteps", () => {
  it("never comes back empty", () => {
    expect(describeSteps([])).not.toBe("");
    expect(describeSteps([{ tool: "search", args: { query: "x" }, result: [], ms: 1 }])).toMatch(/looked in the context/);
    expect(describeSteps([{ tool: "add_claim", args: { text: "a" }, error: "nope", ms: 1 }])).toMatch(/didn't work/);
  });
});
