// Vine Context in a browser tab: the app. Set up on a first visit, then a
// context to start or join, then its chat, claims, questions and people.
// It uses the same theme and components as vine's views (apps/src).
import { Alert } from "@squonkstack/ui/alert";
import { Badge } from "@squonkstack/ui/badge";
import { Button } from "@squonkstack/ui/button";
import { Card } from "@squonkstack/ui/card";
import { Container } from "@squonkstack/ui/container";
import { Heading } from "@squonkstack/ui/heading";
import { HStack } from "@squonkstack/ui/hstack";
import { SettingsIcon } from "@squonkstack/ui/icon";
import { IconButton } from "@squonkstack/ui/icon-button";
import { Spinner } from "@squonkstack/ui/spinner";
import { Split } from "@squonkstack/ui/split";
import { Tabs } from "@squonkstack/ui/tabs";
import { Text } from "@squonkstack/ui/text";
import { TextField } from "@squonkstack/ui/text-field";
import { VStack } from "@squonkstack/ui/vstack";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { Brand } from "../../src/brand.js";
import { VineTheme } from "../../src/theme.js";
import { Chat } from "./Chat.js";
import { Claims, People, Questions, type ContextData } from "./Context.js";
import { loadSettings, saveSettings, type Settings } from "./settings.js";
import { Setup } from "./Setup.js";
import { connect, type Row } from "./vine.js";

// One profile per tab that asks for one (#p=two), so two tabs in one browser can be two members.
const profile = new URLSearchParams(location.hash.slice(1)).get("p") ?? "main";

function readIce(): Row | undefined {
  try {
    return JSON.parse(localStorage.getItem("vine-ice") ?? "null") ?? undefined;
  } catch {
    return undefined;
  }
}

function StartOrJoin({ onCreate, onJoin }: { onCreate(name: string): Promise<void>; onJoin(code: string): Promise<void> }) {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"create" | "join">();
  const [error, setError] = useState<string>();
  const run = (which: "create" | "join", f: () => Promise<void>) => (e: FormEvent) => {
    e.preventDefault();
    setBusy(which);
    setError(undefined);
    void f()
      .catch((err) => setError(String(err?.message ?? err)))
      .finally(() => setBusy(undefined));
  };
  const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return (
    <VStack gap="lg">
      <VStack gap="xs">
        <Heading level={1}>Start or join a context</Heading>
        <Text tone="secondary">A context is what a group knows about a piece of work: its claims and its open questions. Every member keeps a full copy.</Text>
      </VStack>
      {error && <Alert tone="error">{error}</Alert>}
      <Card variant="outlined">
        <form onSubmit={run("create", () => onCreate(slug))}>
          <VStack gap="sm">
            <Heading level={2}>Start a new context</Heading>
            <TextField label="Name" helperText={slug && slug !== name ? `It will be called ${slug}.` : "Lower-case letters, digits and dashes."} value={name} onChange={(e) => setName(e.target.value)} fullWidth autoComplete="off" />
            <HStack justify="end">
              <Button type="submit" variant="primary" pending={busy === "create"} disabled={!slug || !!busy}>
                Create
              </Button>
            </HStack>
          </VStack>
        </form>
      </Card>
      <Card variant="outlined">
        <form onSubmit={run("join", () => onJoin(code.trim()))}>
          <VStack gap="sm">
            <Heading level={2}>Join with a code</Heading>
            <TextField label="Join code" helperText="Someone in the context sends you one. It starts vine1_ and their Vine Context has to be open to answer it." value={code} onChange={(e) => setCode(e.target.value)} fullWidth autoComplete="off" />
            <HStack justify="end">
              <Button type="submit" variant="primary" pending={busy === "join"} disabled={!code.trim() || !!busy}>
                Join
              </Button>
            </HStack>
          </VStack>
        </form>
      </Card>
    </VStack>
  );
}

function App() {
  const vine = useMemo(() => connect(profile), []);
  const [settings, setSettings] = useState<Settings>(() => loadSettings(profile));
  const [booted, setBooted] = useState<Row>();
  const [failed, setFailed] = useState<string>();
  const [settingUp, setSettingUp] = useState(!settings.done);
  const [context, setContext] = useState<string>();
  const [data, setData] = useState<ContextData>();
  const [notice, setNotice] = useState<string>();
  // What the worker was started with: changing it needs the page loaded again.
  const [bootedMeaning] = useState(settings.meaning);

  useEffect(() => {
    vine
      .ask<Row>("boot", { profile, embedder: settings.meaning ? "model" : "words", rerank: settings.rerank, defer: !settings.done, ice: readIce() })
      .then(async (b) => {
        setBooted(b);
        if (b.contexts.length) {
          await vine.ask("open", { name: b.contexts[0] });
          setContext(b.contexts[0]);
        }
      })
      .catch((e) => setFailed(String(e?.message ?? e)));
    // Once: the worker is this tab's vine for as long as the tab is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refresh = useCallback(async () => {
    if (!context) return;
    const [info, claims, questions] = await Promise.all([vine.host<Row>(context, "info"), vine.call<Row[]>(context, "beliefs", { limit: 200 }), vine.call<Row[]>(context, "open_questions", { limit: 200 })]);
    setData({ info, claims, questions });
  }, [vine, context]);

  useEffect(() => {
    void refresh().catch((e) => setNotice(String(e?.message ?? e)));
    return vine.on((e) => {
      if (e.event === "recovering") setNotice("This context's store had a problem and is being rebuilt from its history. Nothing is lost.");
      if (e.event === "recovered") setNotice(undefined);
      if (["changed", "peers", "joined", "removed", "role", "recovered"].includes(e.event)) void refresh().catch(() => undefined);
    });
  }, [vine, refresh]);

  const finishSetup = (s: Settings) => {
    saveSettings(profile, s);
    setSettings(s);
    setSettingUp(false);
    if (s.meaning !== bootedMeaning) location.reload();
  };

  let body;
  if (failed)
    body = (
      <Alert tone="error" title="Vine Context couldn't start">
        {failed}
      </Alert>
    );
  else if (!booted)
    body = (
      <HStack gap="sm" align="center">
        <Spinner label="Starting" />
        <Text tone="muted">Starting…</Text>
      </HStack>
    );
  else if (settingUp) body = <Setup vine={vine} settings={settings} onDone={finishSetup} />;
  else if (!context)
    body = (
      <StartOrJoin
        onCreate={async (name) => {
          await vine.ask("create", { name });
          setContext(name);
        }}
        onJoin={async (code) => {
          const r = await vine.ask<Row>("join", { code });
          setContext(r.context);
        }}
      />
    );
  else if (!data)
    body = (
      <HStack gap="sm" align="center">
        <Spinner label="Opening the context" />
        <Text tone="muted">Opening {context}…</Text>
      </HStack>
    );
  else {
    const linked = (data.info.people ?? []).filter((p: Row) => p.online && p.name !== data.info.you?.name).length;
    body = (
      <VStack gap="md">
        <Split align="center">
          <VStack gap="none">
            <Heading level={2} as="h1">
              {context}
            </Heading>
            <Text tone="muted">
              You are {data.info.you?.name} ({data.info.you?.role})
            </Text>
          </VStack>
          <Badge tone={linked ? "success" : "neutral"} variant="dot">
            {linked ? `${linked} linked` : "No one else linked"}
          </Badge>
        </Split>
        {notice && (
          <Alert tone="warning" variant="tinted">
            {notice}
          </Alert>
        )}
        <Tabs
          listLabel="Context"
          lazy
          items={[
            { value: "chat", label: "Chat", content: <Chat vine={vine} context={context} config={settings.chat} onSettings={() => setSettingUp(true)} /> },
            { value: "claims", label: "Claims", badge: <Badge tone="neutral">{data.claims.length}</Badge>, content: <Claims vine={vine} context={context} data={data} refresh={refresh} /> },
            { value: "questions", label: "Questions", badge: <Badge tone="neutral">{data.questions.length}</Badge>, content: <Questions vine={vine} context={context} data={data} refresh={refresh} /> },
            { value: "people", label: "People", badge: <Badge tone="neutral">{(data.info.people ?? []).length}</Badge>, content: <People vine={vine} context={context} data={data} /> },
          ]}
        />
      </VStack>
    );
  }

  return (
    <Container size="tablet">
      <VStack gap="lg">
        <Split align="center">
          <Brand />
          {booted && !settingUp && <IconButton icon={<SettingsIcon />} label="Settings" variant="ghost" onClick={() => setSettingUp(true)} />}
        </Split>
        {body}
      </VStack>
    </Container>
  );
}

createRoot(document.getElementById("root")!).render(
  <VineTheme>
    <App />
  </VineTheme>,
);
