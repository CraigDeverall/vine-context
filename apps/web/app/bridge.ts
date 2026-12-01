// vine's views (apps/src/views) are MCP Apps: in an agent's chat they talk to
// the MCP server through the host. Here there is no host: this gives a view
// the same bridge, backed by this tab's worker, so the views run unchanged.
import type { Bridge } from "../../src/bridge.js";
import type { Row, Vine } from "./vine.js";

/** How many items the explorer is given, as the MCP server gives it. */
const SNAPSHOT_LIMIT = 200;

/** What open_view answers with for the explorer: the context's snapshot, and where it is from. */
export const snapshot = async (vine: Vine, context: string, at?: unknown): Promise<Row> => ({
  ...(await vine.host<Row>(context, "snapshot", { ...(typeof at === "string" ? { at } : {}), limit: SNAPSHOT_LIMIT })),
  where: context,
});

/** One of vine's tools, as the MCP server would run it for a view or an agent. */
export async function callTool(vine: Vine, context: string, tool: string, args: Row = {}): Promise<unknown> {
  if (tool === "open_view") return snapshot(vine, context, args.at);
  // Taking back a write that hasn't left this browser is the host's, not the model's.
  if (tool === "withdraw" && args.undo_only) return vine.host(context, "take_back", { id: args.id });
  return vine.call(context, tool, args);
}

/** What a view that shows a tool's result is handed (apps/src/views/Receipt.tsx, Conflicts.tsx). */
export const viewData = (context: string, tool: string, title: string, input: Row, result: unknown): Row => ({
  tool,
  title,
  input,
  result,
  where: context,
  ...(result && typeof result === "object" && "change" in result ? { undo: { held: true, withdraw: true } } : {}),
});

/**
 * A bridge for one view. `data` is the result the view opened with. `say` is what a view does to
 * ask the agent for something ("help me settle this conflict"): here it goes to the chat, if there is one.
 */
export function workerBridge(vine: Vine, context: string, data: unknown, o: { say?(text: string): void; wrap?: { tool: string; title: string } } = {}): Bridge {
  const call = async (tool: string, args: Row = {}) => {
    const result = await callTool(vine, context, tool, args);
    // A view that reloads its own tool expects the same wrapping its first result had.
    return o.wrap && tool === o.wrap.tool ? viewData(context, tool, o.wrap.title, args, result) : result;
  };
  return {
    app: undefined,
    input: undefined,
    data,
    failed: undefined,
    canCall: true,
    call,
    run: async (tool: string, args: Row) => (await call(tool, args), "called" as const),
    say: async (text: string) => o.say?.(text),
  } as unknown as Bridge;
}
