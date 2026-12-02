// The graph of a context: vine's own explorer view (apps/src/views/Explorer.tsx),
// the same one an agent shows in a chat as an MCP App. There it talks to the
// MCP server through the host; here its bridge is this tab's worker, so the
// view is unchanged: filter, hide a kind from the legend, replay any moment
// with the slider, and select an item to see its details and links.
import { Alert } from "@squonkstack/ui/alert";
import { useEffect, useMemo, useState } from "react";
import { Explorer } from "../../src/views/Explorer.js";
import { snapshot, workerBridge } from "./bridge.js";
import type { Row, Vine } from "./vine.js";

export function Graph({ vine, context, fill = false }: { vine: Vine; context: string; /** Fill the panel it is in (see Explorer). */ fill?: boolean }) {
  const [snap, setSnap] = useState<Row>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    snapshot(vine, context).then(setSnap, (e) => setError(String(e?.message ?? e)));
  }, [vine, context]);
  const b = useMemo(() => workerBridge(vine, context, snap), [vine, context, snap]);
  if (error) return <Alert tone="error">{error}</Alert>;
  return <Explorer b={b} fill={fill} />;
}
