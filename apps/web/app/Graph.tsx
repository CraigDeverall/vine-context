// The graph of a context: vine's own explorer view (apps/src/views/Explorer.tsx),
// the same one an agent shows in a chat as an MCP App. There it talks to the
// MCP server through the host; here its bridge is this tab's worker, so the
// view is unchanged: filter, hide a kind from the legend, replay any moment
// with the slider, and select an item to see its details and links.
import { Alert } from "@squonkstack/ui/alert";
import { useEffect, useMemo, useState } from "react";
import type { Bridge } from "../../src/bridge.js";
import { Explorer } from "../../src/views/Explorer.js";
import type { Row, Vine } from "./vine.js";

const LIMIT = 200;

export function Graph({ vine, context }: { vine: Vine; context: string }) {
  const [snap, setSnap] = useState<Row>();
  const [error, setError] = useState<string>();

  const bridge = useMemo(() => {
    // What open_view answers with for the explorer: the context's snapshot, and where it is from.
    const snapshot = async (at?: unknown) => ({ ...(await vine.host<Row>(context, "snapshot", { ...(typeof at === "string" ? { at } : {}), limit: LIMIT })), where: context });
    const call = async (tool: string, args: Record<string, unknown> = {}) => (tool === "open_view" ? snapshot(args.at) : vine.call(context, tool, args));
    return { snapshot, call };
  }, [vine, context]);

  useEffect(() => {
    bridge.snapshot().then(setSnap, (e) => setError(String(e?.message ?? e)));
  }, [bridge]);

  if (error) return <Alert tone="error">{error}</Alert>;
  // The parts of the bridge the explorer uses. There is no MCP host here, so nothing to connect to and no agent to ask.
  const b = { app: undefined, input: undefined, data: snap, failed: undefined, canCall: true, call: bridge.call, run: async (tool: string, args: Record<string, unknown>) => (await bridge.call(tool, args), "called" as const), say: async () => undefined } as unknown as Bridge;
  return <Explorer b={b} />;
}
