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
import { Footer } from "@squonkstack/ui/footer";
import { AddIcon, ArrowLeftIcon, ChatIcon, ExploreIcon, HelpIcon, LaptopIcon, LayersIcon, LockIcon, NetworkIcon, QuoteIcon, SettingsIcon, UsersIcon, VerifiedIcon, WarningIcon } from "@squonkstack/ui/icon";
import { IconButton } from "@squonkstack/ui/icon-button";
import { Link } from "@squonkstack/ui/link";
import { Select } from "@squonkstack/ui/select";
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
import { deleteChats } from "./chats.js";
import { Graph } from "./Graph.js";
import { TabLabel, useNarrow, useSelectedTabInView } from "./narrow.js";
import { forgetView, lastKey as lastKeyOf, saveView, viewOf } from "./local.js";
import { names } from "../../../src/p2p/advice.js";
import { readIce, turnOf } from "./network.js";
import { aboutRelay } from "../platform/wording.js";
import { NameCard, SettingsArea } from "./SettingsArea.js";
import { Claims, ConflictsTab, People, Questions, type ContextData } from "./Context.js";
import { loadSettings, saveSettings, type Settings } from "./settings.js";
import { Setup } from "./Setup.js";
import { connect } from "./tabs.js";
import type { Row } from "./vine.js";

/** The site that says what Vine Context is: the app links back to it. */
const SITE = "https://vine-context.org/";

// One profile per tab that asks for one (#p=two), so two tabs in one browser can be two members.
// A name the worker won't take (it keeps to lower-case letters and digits, 12 at most) is "main" here too:
// otherwise the page would hold one profile's tab lock while the worker opened another's files.
const asked = new URLSearchParams(location.hash.slice(1)).get("p") ?? "";
const profile = /^[a-z0-9]{1,12}$/.test(asked) ? asked : "main";
// The example that ships with vine lives in a profile of its own, apart from the visitor's own identity and contexts.
const EXAMPLE = "example";
const isExample = profile === EXAMPLE;
/** Loads the page again on another profile. */
const goTo = (p: string) => {
  location.hash = p === "main" ? "" : `p=${p}`;
  location.reload();
};

/** What holds for every context, said where it is always in view. Each line is a property of vine, not a promise about this page. */
function Assurances() {
  const items = [
    { icon: <LockIcon />, text: "Encrypted between members" },
    { icon: <LaptopIcon />, text: "Kept in this browser, on this computer" },
    { icon: <NetworkIcon />, text: "Shared peer to peer, with no server in between" },
    { icon: <VerifiedIcon />, text: "Every change signed by its author" },
  ];
  return (
    <Footer tone="page">
      <HStack gap="md" wrap justify="center">
        {items.map((it) => (
          <HStack key={it.text} gap="xxs" align="center">
            <Text as="span" tone="muted">
              {it.icon}
            </Text>
            <Text as="span" tone="muted" style={{ fontSize: "var(--squonk-roles-type-small)" }}>
              {it.text}
            </Text>
          </HStack>
        ))}
      </HStack>
    </Footer>
  );
}

function StartOrJoin({ onCreate, onJoin, onRelay }: { onCreate(name: string): Promise<void>; onJoin(code: string): Promise<void>; /** Opens the relay form. */ onRelay(): void }) {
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
      {error && (
        <Alert tone="error">
          <VStack gap="xs">
            <Text>{error}</Text>
            {aboutRelay(error) && (
              <HStack>
                <Button variant="secondary" onClick={onRelay}>
                  <NetworkIcon /> Set up a relay
                </Button>
              </HStack>
            )}
          </VStack>
        </Alert>
      )}
      <Card variant="outlined">
        <VStack gap="sm">
          <Heading level={2}>Explore an example</Heading>
          <Text tone="secondary">
            Four people building Vine Context for a hackathon, over ten days: what they decided, what they changed their minds about, a disagreement they settled and one they didn't. It opens apart from your own
            contexts, and you can change anything in it.
          </Text>
          <HStack justify="end">
            <Button variant="primary" onClick={() => goTo(EXAMPLE)}>
              Open the example
            </Button>
          </HStack>
        </VStack>
      </Card>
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
  /** Settings is open, at this tab of it. */
  const [inSettings, setInSettings] = useState<string>();
  /** The label ("" for none) of a join code someone used without the two browsers managing to connect. */
  const [blockedJoin, setBlockedJoin] = useState<string>();
  const [context, setContext] = useState<string>();
  /** Every context this browser has, and whether another is being started or joined. */
  const [contexts, setContexts] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  /** The context being opened as the page starts: building its store can take a few seconds. */
  const [opening, setOpening] = useState<string>();
  /** The saved files were missing when the page started: put back from the spare copy, or gone. */
  const [lost, setLost] = useState<"restored" | "gone">();
  const [tab, setTabNow] = useState("chat");
  /** A context that was just deleted from this browser, said once. */
  const [deleted, setDeleted] = useState<string>();
  /** Something a view asked the chat for ("help me settle this conflict"), until the chat takes it. */
  const [ask, setAsk] = useState<string>();
  const askChat = (text: string) => {
    if (settings.chat.kind === "none") return void setNotice("Chat is off, so there is no assistant to ask. Choose a chat model in Settings, or settle it from the Claims tab by adding the claim that is right.");
    setAsk(text);
    setTab("chat");
  };
  // On a phone only the open tab shows its name and count, so the row is short: a warning count always shows.
  const narrow = useNarrow();
  const name = (value: string, label: string) => <TabLabel shown={!narrow || tab === value}>{label}</TabLabel>;
  const count = (value: string, n: number) => (!narrow || tab === value ? <Badge tone="neutral">{n}</Badge> : undefined);
  useSelectedTabInView();
  const lastKey = lastKeyOf(profile);
  const [data, setData] = useState<ContextData>();
  // The tab a context was left on is the one it opens on, in this visit and the next.
  const setTab = (t: string) => {
    setTabNow(t);
    if (context) saveView(profile, context, { tab: t });
  };
  useEffect(() => {
    if (context) setTabNow(viewOf(profile, context).tab ?? "chat");
  }, [context]);
  const [notice, setNotice] = useState<string>();
  // What the worker was started with: changing it needs the page loaded again.
  const [bootedMeaning] = useState(settings.meaning);

  useEffect(() => {
    vine
      .ask<Row>("boot", { profile, embedder: settings.meaning ? "model" : "words", rerank: settings.rerank, defer: !settings.done, ice: readIce(), example: isExample })
      .then(async (b) => {
        setBooted(b);
        // Asked for once the page is in use: a browser that agrees won't clear this page's storage when space runs short.
        void navigator.storage?.persist?.().catch(() => false);
        // This browser remembers that it has saved something here. Starting with nothing saved after that means the files went missing.
        const knownKey = `vine-known-${profile}`;
        if (!isExample) {
          if (localStorage.getItem(knownKey) && !b.saved_files) setLost("gone");
          else if (b.from_copy) setLost("restored");
          localStorage.setItem(knownKey, b.fingerprint);
        }
        setContexts(b.contexts);
        if (b.contexts.length) {
          // The one that was open last time, if this browser still has it.
          const last = localStorage.getItem(lastKey);
          const first = last && b.contexts.includes(last) ? last : b.contexts[0];
          setOpening(first);
          await vine.ask("open", { name: first });
          setContext(first);
          setOpening(undefined);
        }
      })
      .catch((e) => setFailed(String(e?.message ?? e)));
    // Once: the worker is this tab's vine for as long as the tab is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refresh = useCallback(async () => {
    if (!context) return;
    const [info, status, claims, questions, conflicts] = await Promise.all([
      vine.host<Row>(context, "info"),
      // For the members who were found but can't be linked to: info doesn't list them.
      vine.host<Row>(context, "status").catch(() => ({}) as Row),
      vine.call<Row[]>(context, "beliefs", { limit: 200 }),
      vine.call<Row[]>(context, "open_questions", { limit: 200 }),
      vine.call<Row[]>(context, "conflicts", {}),
    ]);
    setData({ info, unreachable: status.unreachable ?? [], claims, questions, conflicts });
  }, [vine, context]);

  useEffect(() => {
    void refresh().catch((e) => setNotice(String(e?.message ?? e)));
    return vine.on((e) => {
      if (e.event === "recovering") setNotice("This context's store had a problem and is being rebuilt from its history. Nothing is lost.");
      if (e.event === "recovered") setNotice(undefined);
      // Someone used a join code from this browser and the two couldn't connect. Gone once anyone gets in.
      if (e.event === "join_blocked" && e.data.context === context) setBlockedJoin(String(e.data.invite?.label ?? ""));
      if (e.event === "joined") setBlockedJoin(undefined);
      if (["changed", "peers", "joined", "removed", "role", "recovered", "unreachable"].includes(e.event)) void refresh().catch(() => undefined);
    });
  }, [vine, refresh, context]);
  // A notice about one context's join code doesn't follow the person to another.
  useEffect(() => setBlockedJoin(undefined), [context]);

  /** Shows a context this browser has: opened in the worker if it isn't yet, and remembered for next time. */
  const show = async (name: string) => {
    await vine.ask("open", { name });
    setData(undefined);
    setContext(name);
    setContexts((all) => (all.includes(name) ? all : [...all, name]));
    setAdding(false);
    localStorage.setItem(lastKey, name);
  };

  /** A context's files are gone from this browser: what the page kept about it goes too, and another is shown. */
  const afterDelete = async (name: string, left: string[]) => {
    forgetView(profile, name);
    // Its chats go with it. A failure here leaves them in this browser, and is said.
    await deleteChats(profile, name).catch(() => setNotice(`${name} was deleted, but its saved chats could not be removed from this browser.`));
    setContexts(left);
    setDeleted(name);
    if (name !== context) return;
    setData(undefined);
    setContext(undefined);
    setInSettings(undefined);
    if (left[0]) await show(left[0]);
  };

  const finishSetup = (s: Settings) => {
    saveSettings(profile, s);
    setSettings(s);
    setSettingUp(false);
    if (s.meaning !== bootedMeaning) location.reload();
  };
  // A context that is open takes a new name when it next starts: so, load the page again.
  const renamed = (name: string, reload: boolean) => {
    setBooted((b) => (b ? { ...b, name } : b));
    if (reload) location.reload();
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
  else if (settingUp) body = <Setup vine={vine} settings={settings} onDone={finishSetup} name={<NameCard vine={vine} name={String(booted.name ?? "")} onSaved={renamed} />} />;
  else if (inSettings)
    body = (
      <SettingsArea
        vine={vine} settings={settings} booted={booted} backTo={context ?? "start"}
        tab={inSettings}
        contexts={contexts}
        context={context}
        locked={isExample}
        onOpen={(name) => void show(name).then(() => setInSettings(undefined), (e) => setNotice(String(e?.message ?? e)))}
        onDeleted={(name, left) => void afterDelete(name, left).catch((e) => setFailed(String(e?.message ?? e)))}
        onBack={() => setInSettings(undefined)}
        onSettings={finishSetup}
        onName={renamed}
      />
    );
  else if (opening && !context)
    body = (
      <HStack gap="sm" align="center">
        <Spinner label="Opening the context" />
        <Text tone="muted">Opening {opening}…</Text>
      </HStack>
    );
  else if (!context || adding)
    body = (
      <VStack gap="md">
        {context && (
          <HStack>
            <Button variant="ghost" onClick={() => setAdding(false)}>
              <ArrowLeftIcon /> Back to {context}
            </Button>
          </HStack>
        )}
        <StartOrJoin
          onCreate={async (name) => {
            await vine.ask("create", { name });
            await show(name);
          }}
          onJoin={async (code) => {
            const r = await vine.ask<Row>("join", { code });
            await show(r.context);
          }}
          onRelay={() => setInSettings("connection")}
        />
      </VStack>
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
    // Members found through the signalling relays whose links keep failing to connect.
    const unreachable: string[] = data.unreachable.map((u: Row) => String(u.name));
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
          <HStack gap="sm" align="center" wrap justify="end">
            <Badge tone={linked ? "success" : "neutral"} variant="dot">
              {linked ? `${linked} linked` : "No one else linked"}
            </Badge>
            {contexts.length > 0 && <Select aria-label="Context" value={context} options={contexts.map((c) => ({ value: c, label: c }))} onChange={(c) => c && c !== context && void show(c).catch((e) => setNotice(String(e?.message ?? e)))} />}
            {!isExample && (
              <Button variant="ghost" onClick={() => setAdding(true)}>
                <AddIcon /> Add a context
              </Button>
            )}
            {!isExample && (
              <Button variant="ghost" onClick={() => setInSettings("contexts")}>
                <LayersIcon /> Manage
              </Button>
            )}
          </HStack>
        </Split>
        {isExample && (
          <Alert tone="info" variant="tinted">
            <VStack gap="xs">
              <Text>This is an example, and here you are Craig, who started it. Ask it things, record things, open the Graph and drag its slider back through ten days. What you change stays in this browser and is shared with no one.</Text>
              <HStack>
                <Button variant="secondary" onClick={() => goTo("main")}>
                  Leave the example
                </Button>
              </HStack>
            </VStack>
          </Alert>
        )}
        {notice && (
          <Alert tone="warning" variant="tinted">
            {notice}
          </Alert>
        )}
        {blockedJoin !== undefined && (
          <Alert tone="warning" variant="tinted" title={blockedJoin ? `Someone used the join code "${blockedJoin}", but couldn't connect` : "Someone used your join code, but couldn't connect"}>
            <VStack gap="xs">
              <Text>
                {turnOf(readIce())
                  ? "Neither a direct link nor this browser's relay got through to them. Check the relay in Settings. The code still works."
                  : "The networks between you block direct links, so they aren't in yet. A relay passes the traffic along, and only one of you needs one. The code still works: they can try again once a relay is set."}
              </Text>
              <HStack gap="sm">
                <Button variant="secondary" onClick={() => setInSettings("connection")}>
                  <NetworkIcon /> {turnOf(readIce()) ? "Check the relay" : "Set up a relay"}
                </Button>
                <Button variant="ghost" onClick={() => setBlockedJoin(undefined)}>
                  Dismiss
                </Button>
              </HStack>
            </VStack>
          </Alert>
        )}
        {/* With a link to anyone, changes still arrive, passed along: nothing for the person to do. */}
        {!linked && unreachable.length > 0 && (
          <Alert tone="warning" variant="tinted" title={`Found ${names(unreachable)}, but couldn't link`}>
            <VStack gap="xs">
              <Text>
                {turnOf(readIce())
                  ? "Neither a direct link nor this browser's relay got through. Check the relay in Settings."
                  : "The networks between you block direct links. A relay passes the traffic along, and only one of you needs one. Nothing is lost meanwhile: changes are sent when a link is made."}
              </Text>
              <HStack>
                <Button variant="secondary" onClick={() => setInSettings("connection")}>
                  <NetworkIcon /> {turnOf(readIce()) ? "Check the relay" : "Set up a relay"}
                </Button>
              </HStack>
            </VStack>
          </Alert>
        )}
        <Tabs
          key={context}
          listLabel="Context"
          lazy
          value={tab}
          onValueChange={setTab}
          items={[
            { value: "chat", label: name("chat", "Chat"), content: <Chat vine={vine} profile={profile} context={context} config={settings.chat} data={data} ask={ask} onAsked={() => setAsk(undefined)} onSettings={() => setInSettings("models")} />, icon: <ChatIcon /> },
            { value: "claims", label: name("claims", "Claims"), badge: count("claims", data.claims.length), content: <Claims vine={vine} context={context} data={data} refresh={refresh} />, icon: <QuoteIcon /> },
            { value: "questions", label: name("questions", "Questions"), badge: count("questions", data.questions.length), content: <Questions vine={vine} context={context} data={data} refresh={refresh} />, icon: <HelpIcon /> },
            {
              value: "conflicts",
              label: name("conflicts", "Conflicts"),
              badge: data.conflicts.length ? <Badge tone="warning">{data.conflicts.length}</Badge> : count("conflicts", 0),
              content: <ConflictsTab vine={vine} context={context} data={data} onAsk={askChat} />,
              icon: <WarningIcon />,
            },
            { value: "graph", label: name("graph", "Graph"), content: <Graph vine={vine} context={context} />, icon: <ExploreIcon /> },
            { value: "people", label: name("people", "People"), badge: count("people", (data.info.people ?? []).length), content: <People vine={vine} context={context} data={data} canInvite={!isExample} />, icon: <UsersIcon /> },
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
          <HStack gap="sm" align="center">
            {/* The way back to the site that explains Vine Context. */}
            <Link href={SITE} variant="subtle" underline="hover">vine-context.org</Link>
            {booted && !settingUp && !inSettings && <IconButton icon={<SettingsIcon />} label="Settings" variant="ghost" onClick={() => setInSettings("you")} />}
          </HStack>
        </Split>
        {lost === "gone" && (
          <Alert tone="error" title="This browser's saved contexts are missing" onDismiss={() => setLost(undefined)}>
            Vine Context had saved your identity and contexts in this browser, and they are no longer there, so it has started afresh. Contexts you shared are still with the other members: ask one of them for a new join code.
          </Alert>
        )}
        {lost === "restored" && (
          <Alert tone="warning" variant="tinted" onDismiss={() => setLost(undefined)}>
            This browser's saved files were missing and have been put back from a spare copy. Nothing should be lost.
          </Alert>
        )}
        {deleted && (
          <Alert tone="success" variant="tinted" onDismiss={() => setDeleted(undefined)}>
            {deleted} was deleted from this browser. Other members keep their copies.
          </Alert>
        )}
        {body}
        <Assurances />
      </VStack>
    </Container>
  );
}

createRoot(document.getElementById("root")!).render(
  <VineTheme>
    <App />
  </VineTheme>,
);
