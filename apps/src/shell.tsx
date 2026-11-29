// The localhost host page for `vine ui`: for agents that can't show MCP
// Apps, the same views in a browser tab. It is a minimal MCP Apps host: an MCP
// client (over Streamable HTTP, to this machine's vine) and an AppBridge per
// view, in a sandboxed iframe.

import { AppBridge, PostMessageTransport } from "@modelcontextprotocol/ext-apps/app-bridge";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Alert } from "@squonkstack/ui/alert";
import { Container } from "@squonkstack/ui/container";
import { HStack } from "@squonkstack/ui/hstack";
import { Spinner } from "@squonkstack/ui/spinner";
import { Tabs } from "@squonkstack/ui/tabs";
import { Textarea } from "@squonkstack/ui/textarea";
import { VStack } from "@squonkstack/ui/vstack";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Brand } from "./brand";
import { VineTheme } from "./theme";

/** One tab: a tool that shows a view, and the arguments to call it with. */
interface AppTool {
  key: string;
  name: string;
  args: Record<string, unknown>;
  title: string;
  uri: string;
}

/** The views open_view shows, a tab for each. Its `console` is the Contexts view opened on its connection details, so it has no tab of its own. */
const OPEN_VIEWS = [
  ["contexts", "Contexts"],
  ["explorer", "Explorer"],
] as const;

// The token comes in the URL fragment, so it never reaches a server log or a Referer header.
const token = new URLSearchParams(location.hash.slice(1)).get("token") ?? "";

async function connect(): Promise<Client> {
  const client = new Client({ name: "vine-ui", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("/mcp", location.origin), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }),
  );
  return client;
}

/** Tools that show a view and need no input: the shell's tabs. */
async function appTools(client: Client): Promise<AppTool[]> {
  const { tools } = await client.listTools();
  return tools
    .filter((t) => typeof (t._meta as any)?.ui?.resourceUri === "string" && !(t.inputSchema.required ?? []).length)
    .flatMap((t) => {
      const uri = (t._meta as any).ui.resourceUri as string;
      if (t.name === "open_view") return OPEN_VIEWS.map(([view, title]) => ({ key: view, name: t.name, args: { view }, title, uri }));
      return [{ key: t.name, name: t.name, args: {}, title: t.title ?? t.name, uri }];
    });
}

// A view's page is over a megabyte and never changes while this page is open: read it once.
const pages = new Map<string, Promise<string>>();
function page(client: Client, uri: string): Promise<string> {
  let p = pages.get(uri);
  if (!p) {
    p = client.readResource({ uri }).then((res) => (res.contents[0] as { text?: string }).text ?? "");
    p.catch(() => pages.delete(uri));
    pages.set(uri, p);
  }
  return p;
}

function View({ client, tool: { name, args, title, uri }, onMessage }: { client: Client; tool: AppTool; onMessage: (text: string) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(480);
  const [error, setError] = useState<string>();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let bridge: AppBridge | undefined;
    let cancelled = false;
    (async () => {
      const html = await page(client, uri);
      const iframe = frame.current!;
      const theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
      bridge = new AppBridge(
        client,
        { name: "vine ui", version: "1" },
        { openLinks: {}, serverTools: {}, logging: {} },
        { hostContext: { theme, platform: "web", displayMode: "inline" } as never },
      );
      bridge.onsizechange = ({ height: h }) => h && setHeight(Math.min(Math.max(h + 4, 200), 4000));
      bridge.onmessage = async (p) => {
        const text = p.content.map((c: any) => (c.type === "text" ? c.text : "")).join("\n");
        onMessage(text);
        return {};
      };
      bridge.onopenlink = async ({ url }) => {
        if (/^https?:/.test(url)) window.open(url, "_blank", "noopener");
        return {};
      };
      bridge.oninitialized = async () => {
        await bridge!.sendToolInput({ arguments: args });
        const result = await client.callTool({ name: name, arguments: args });
        if (cancelled) return;
        await bridge!.sendToolResult(result as never);
        setReady(true);
      };
      // Listen before the view loads, so its first message (ui/initialize) can't be missed.
      await bridge.connect(new PostMessageTransport(iframe.contentWindow!, iframe.contentWindow!));
      // The view gets an opaque origin: scripts only, no access to this page.
      iframe.srcdoc = html;
    })().catch((e: Error) => setError(e.message));
    return () => {
      cancelled = true;
      void bridge?.close();
    };
  }, [client, name, args, uri, onMessage]);

  return (
    <>
      {error && <Alert tone="error">{error}</Alert>}
      {!ready && !error && (
        <HStack gap="xs" align="center" role="status">
          <Spinner />
          <span>Loading…</span>
        </HStack>
      )}
      {/* Out of sight until it has its data: the view draws a loading line of its own meanwhile, which under this one read as loading twice. */}
      {/* allow="fullscreen": the graph's Full screen button takes the whole window, not just this frame. */}
      <iframe ref={frame} title={title} sandbox="allow-scripts" allow="fullscreen" style={{ width: "100%", height: ready || error ? height : 0, visibility: ready || error ? "visible" : "hidden", border: 0, display: "block" }} />
    </>
  );
}

function Shell() {
  const [client, setClient] = useState<Client>();
  const [tools, setTools] = useState<AppTool[]>([]);
  const [active, setActive] = useState<string>(new URLSearchParams(location.search).get("view") ?? "contexts");
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState<string>();
  const [gen, setGen] = useState(0);

  useEffect(() => {
    connect()
      .then(async (c) => {
        setClient(c);
        setTools(await appTools(c));
      })
      .catch((e: Error) => setError(`Can't reach vine: ${e.message}. Is \`vine ui\` still running?`));
  }, []);

  const pick = async (key: string) => {
    setActive(key);
    setGen((g) => g + 1);
    if (client) setTools(await appTools(client)); // the model's tools change after use_context or a role change
    history.replaceState(null, "", `?view=${key}${location.hash}`);
  };

  const tool = tools.find((t) => t.key === active) ?? tools[0];
  const label = (t: AppTool) => t.title.replace(/^Open the /, "").replace(/^./, (c) => c.toUpperCase());
  return (
    <Container size="desktop">
      <VStack gap="md" style={{ paddingBlock: "var(--squonk-spacing-md)" }}>
        <Brand />
        {message && (
          <Alert tone="info" variant="tinted" title="Paste this to your agent" onDismiss={() => setMessage(undefined)}>
            <Textarea
              label="Message for your agent"
              readOnly
              value={message}
              fullWidth
              autoResize
              onFocus={(e: React.FocusEvent<HTMLTextAreaElement>) => e.currentTarget.select()}
            />
          </Alert>
        )}
        {error && <Alert tone="error">{error}</Alert>}
        {tools.length === 0 && !error && (
          <HStack gap="xs" align="center" role="status">
            <Spinner />
            <span>Loading…</span>
          </HStack>
        )}
        {tools.length > 0 && (
          <Tabs
            listLabel="Views"
            value={tool?.key}
            onValueChange={pick}
            items={tools.map((t) => ({
              value: t.key,
              label: label(t),
              content: client && tool?.key === t.key ? <View key={`${t.key}:${gen}`} client={client} tool={t} onMessage={setMessage} /> : null,
            }))}
          />
        )}
      </VStack>
    </Container>
  );
}

createRoot(document.getElementById("root")!).render(
  <VineTheme>
    <Shell />
  </VineTheme>,
);
