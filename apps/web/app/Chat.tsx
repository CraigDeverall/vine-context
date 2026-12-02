// Chat with a context, as an agent's chat is with the vine-context plugin:
// the reply in plain words, a line for each tool that was used, and vine's
// own views (the MCP Apps: the receipt of a write, the conflicts, the graph)
// shown in the conversation where an agent's host would show them.
//
// Two ways to a reply, by what the model can do:
//   - A model behind a server that takes tools (models/agent.ts) is given
//     vine's tools and chooses among them itself, over several steps.
//   - A small model in the browser decides one small thing at a time
//     (models/chat.ts), and this panel makes the tool call.
// Either way the page makes every call, and a write can be taken back from
// its receipt while vine still holds it.
import { Alert } from "@squonkstack/ui/alert";
import { Badge } from "@squonkstack/ui/badge";
import { Block } from "@squonkstack/ui/block";
import { Button } from "@squonkstack/ui/button";
import { Code } from "@squonkstack/ui/code";
import { EmptyState } from "@squonkstack/ui/empty-state";
import { HStack } from "@squonkstack/ui/hstack";
import { AddIcon, ChatIcon, DeleteIcon, SendIcon } from "@squonkstack/ui/icon";
import { Motion } from "@squonkstack/ui/motion";
import { ScrollBox } from "@squonkstack/ui/scroll-box";
import { Text } from "@squonkstack/ui/text";
import { Textarea } from "@squonkstack/ui/textarea";
import { VStack } from "@squonkstack/ui/vstack";
import { useEffect, useMemo, useRef, useState } from "react";
import { LinkButton } from "../../src/linkbutton.js";
import { Conflicts } from "../../src/views/Conflicts.js";
import { Receipt } from "../../src/views/Receipt.js";
import { agentTurn, NoTools, trimWire, type ToolSpec, type Wire } from "../models/agent.js";
import { APP_OPTIONS, asItems, SEARCH_LIMIT, turn, type Notebook } from "../models/chat.js";
import { GpuLost } from "../models/gpu.js";
import type { ProviderConfig } from "../models/provider.js";
import { callTool, viewData, workerBridge } from "./bridge.js";
import { deleteChat, listChats, loadChat, saveChat, type ChatSummary } from "./chats.js";
import type { ContextData } from "./Context.js";
import { Graph } from "./Graph.js";
import { saveView, viewOf } from "./local.js";
import { Progress } from "./Progress.js";
import { providerFor } from "./provider-cache.js";
import type { Row, Vine } from "./vine.js";

/** One tool call made for a reply. */
interface Step {
  tool: string;
  args: Row;
  result?: unknown;
  error?: string;
}
interface Message {
  id: number;
  from: "you" | "vine";
  text: string;
  steps?: Step[];
  /** Items listed under the reply (what a search found, for one). */
  items?: { kind: string; text: string }[];
  /** A lookup that found no answer: what was asked, to add to the open questions if the person wants. */
  offer?: string;
  failed?: boolean;
  /** The failure was the chat model's graphics giving out: the reply offers the way to another model. */
  gpu?: boolean;
  seconds?: number;
}
type Reply = Omit<Message, "id" | "from">;

const LINKED: Record<string, string> = { answers: "It answers", replaces: "It replaces", supports: "It supports" };
const small = { fontSize: "var(--squonk-roles-type-small)" } as const;

/** Shown where an agent's host would show the explorer: asked for in words, not a tool of the model. */
const SHOW_GRAPH: ToolSpec = {
  name: "open_view",
  title: "Show the graph",
  kind: "read",
  description: "Show the person this context as a graph they can explore, here in the chat. Use it when they ask to see the graph, a map or picture of the context, or how things connect. It takes no arguments.",
  input: {},
};

/** What a step came to, in a few words. */
function outcome(s: Step): string {
  if (s.error) return "failed";
  if (Array.isArray(s.result)) return `${s.result.length} ${s.result.length === 1 ? "result" : "results"}`;
  if (s.tool === "open_view") return "shown above";
  return "done";
}

/** One tool call, as a line that opens to what went in and what came back. */
function ToolLine({ step, title }: { step: Step; title: string }) {
  const [open, setOpen] = useState(false);
  return (
    <VStack gap="xxs">
      <HStack gap="xs" align="center" wrap>
        <Badge tone={step.error ? "error" : "neutral"} variant="dot">
          {title}
        </Badge>
        <Text as="span" tone="muted" style={small}>
          {outcome(step)}
        </Text>
        <LinkButton style={small} onClick={() => setOpen((v) => !v)}>
          {open ? "Hide details" : "Details"}
        </LinkButton>
      </HStack>
      {open && <Code block>{JSON.stringify({ tool: step.tool, input: step.args, ...(step.error ? { error: step.error } : { result: step.result }) }, null, 1).slice(0, 4000)}</Code>}
    </VStack>
  );
}

/** When a chat was last used, as the list says it. */
const when = (t: number) => new Date(t).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function Chat({ vine, profile, context, config, data, ask, onAsked, onSettings }: { vine: Vine; profile: string; context: string; config: ProviderConfig; data: ContextData; /** A message another view wants sent, as if the person had typed it. */ ask?: string; onAsked?(): void; onSettings(): void }) {
  const [messages, setMessages] = useState<Message[]>([]);
  /** The saved chat on screen. None until the first message of a new one. */
  const [chatId, setChatId] = useState<string>();
  /** This context's saved chats, and whether the list is open. */
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [listing, setListing] = useState(false);
  /** The chat that was open last time has been read (or there was none): nothing is sent or saved before. */
  const [loaded, setLoaded] = useState(false);
  const [saveError, setSaveError] = useState<string>();
  /** The chat whose delete button was pressed, until it is confirmed or kept. */
  const [doomed, setDoomed] = useState<string>();
  const created = useRef(0);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [working, setWorking] = useState<string[]>([]);
  const [loading, setLoading] = useState<{ value: number; note: string }>();
  const [spec, setSpec] = useState<Row>();
  const nextId = useRef(1);
  const end = useRef<HTMLDivElement>(null);
  /** The agent's conversation so far, as the model server takes it. */
  const wire = useRef<Wire>([]);
  /** The server turned tools down once: it isn't asked again. */
  const noTools = useRef(false);
  const provider = providerFor(config);

  // In braces: newer browsers return a Promise from scrollIntoView, and an effect must return nothing or a cleanup.
  useEffect(() => {
    void end.current?.scrollIntoView({ block: "nearest" });
  }, [messages, busy, working]);
  // The context's tools and guide, as its host describes them.
  useEffect(() => {
    void vine.host<Row>(context, "describe").then(setSpec, () => setSpec(undefined));
  }, [vine, context]);

  /** Puts a saved chat on screen, or with no id an empty one. */
  const show = async (id?: string) => {
    const saved = id ? await loadChat<Message>(id).catch(() => undefined) : undefined;
    const found = saved && saved.profile === profile && saved.context === context ? saved : undefined;
    setMessages(found?.messages ?? []);
    wire.current = (found?.wire as Wire | undefined) ?? [];
    nextId.current = Math.max(0, ...(found?.messages ?? []).map((m) => m.id)) + 1;
    created.current = found?.created ?? 0;
    setChatId(found?.id);
    saveView(profile, context, { chat: found?.id ?? null });
    setListing(false);
  };
  const relist = () => listChats(profile, context).then(setChats, () => undefined);

  // The chat that was open when this context was last on screen comes back, with the list of the others.
  useEffect(() => {
    let stale = false;
    void (async () => {
      const all = await listChats(profile, context).catch(() => []);
      if (stale) return;
      setChats(all);
      const last = viewOf(profile, context).chat;
      // null is a new chat the person started and left empty; nothing remembered is the most recent one.
      await show(last === null ? undefined : (last ?? all[0]?.id));
      if (!stale) setLoaded(true);
    })();
    return () => {
      stale = true;
    };
    // Once for a context: `show` changes on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile, context]);

  // Saved after every message, so closing the tab loses nothing that was on screen.
  useEffect(() => {
    if (!loaded || !chatId || !messages.length) return;
    const first = messages.find((m) => m.from === "you")?.text ?? messages[0]!.text;
    const title = first.replace(/\s+/g, " ").trim();
    void saveChat({ id: chatId, profile, context, title: title.length > 80 ? `${title.slice(0, 79)}…` : title, created: created.current, updated: Date.now(), messages, wire: wire.current })
      .then(() => (setSaveError(undefined), relist()))
      .catch((e) => setSaveError(String((e as Error)?.message ?? e)));
    // `relist` changes on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, chatId, loaded]);

  // A view elsewhere on the page asked for something: it is sent as a message, once.
  useEffect(() => {
    // Not before the context's tools are known: a model that takes tools would be sent down the other path.
    if (!ask || busy || !loaded || !provider || (config.kind === "openai" && !spec)) return;
    onAsked?.();
    void send(ask);
    // Only when something new is asked, or the tools arrive: `send` and `busy` change on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask, spec, loaded]);

  const titles = useMemo(() => new Map<string, string>([...((spec?.tools ?? []) as ToolSpec[]), SHOW_GRAPH].map((t) => [t.name, t.title])), [spec]);

  if (!provider)
    return (
      <EmptyState
        icon={<ChatIcon />}
        title="Chat is off"
        body="Everything chat does can be done from the Claims and Questions tabs. To talk to your context in plain words, choose a chat model."
        action={<Button onClick={onSettings}>Choose a chat model</Button>}
      />
    );

  const add = (m: Omit<Message, "id">) => setMessages((all) => [...all, { ...m, id: nextId.current++ }]);
  const notebook: Notebook = {
    async search(query) {
      return asItems((await vine.call<Row[]>(context, "search", { query, limit: SEARCH_LIMIT })) ?? []);
    },
  };

  /** What a session's hooks tell an agent, with the context's own guide: who it is talking to, where, and what belongs there. */
  const system = () => {
    const people = (data.info.people ?? []).length;
    return [
      `You are the assistant in "${context}", a shared context of Vine Context: what a group knows, as dated claims and open questions, kept by every member and synced between them. You are talking with ${data.info.you?.name ?? "a member"}.`,
      `It holds ${data.claims.length} current ${data.claims.length === 1 ? "claim" : "claims"} and ${data.questions.length} open ${data.questions.length === 1 ? "question" : "questions"}, and has ${people} ${people === 1 ? "person" : "people"} in it.${data.info.description ? ` It is for: ${data.info.description}` : ""}`,
      "Use it during ordinary conversation, not only when asked. When the person states a decision, a fact or something still unknown, record it (add_claim, ask_question), searching first for what is already there and linking to it. Before answering what the group may already know, look there (search, open_questions).",
      ...(data.info.you?.name ? [`What you record is read by the other members and their agents, so write it to stand alone: use "${data.info.you.name}" in place of "I", "me" or "my".`] : []),
      "Reply in plain sentences, briefly, as a person would. Say what you recorded in one short line; the person sees each record beside your reply, with a way to undo it. Don't show ids unless asked. If the person only greets you or asks about you, just answer.",
      String(spec?.guide ?? ""),
    ].join("\n\n");
  };

  /** A turn with a model that chooses its own tools. */
  async function asAgent(say: string, cfg: Extract<ProviderConfig, { kind: "openai" }>): Promise<Reply> {
    const steps: Step[] = [];
    const t = await agentTurn(
      {
        baseUrl: cfg.baseUrl,
        model: cfg.model,
        apiKey: cfg.apiKey,
        system: system(),
        tools: [...((spec?.tools ?? []) as ToolSpec[]), SHOW_GRAPH],
        call: async (tool, args) => {
          const result = await callTool(vine, context, tool, args);
          // The model is told the graph is on screen, not sent the whole of it.
          return tool === "open_view" ? { shown: "the graph, in the chat", items: (result as Row).nodes?.length, links: (result as Row).edges?.length } : result;
        },
        onStep: (s) => {
          steps.push({ tool: s.tool, args: s.args, result: s.result, error: s.error });
          setWorking((w) => [...w, titles.get(s.tool) ?? s.tool]);
        },
      },
      wire.current,
      say,
    );
    trimWire(wire.current);
    return { text: t.reply || "Done.", steps };
  }

  /** A turn with a small model: it says what the message is, and the page makes the call. */
  async function asLoop(say: string): Promise<Reply> {
    const t = await turn(provider!, say, notebook, { ...APP_OPTIONS, name: data.info.you?.name });
    if (t.tool === "answer") return { text: t.reply || "Hello." };
    if (t.tool === "search") {
      const found = t.found ?? [];
      return { text: t.reply || "The context doesn't have that yet.", steps: [{ tool: "search", args: t.args, result: found }], items: found.map((f) => ({ kind: f.kind, text: f.text })), offer: t.unanswered ? say : undefined };
    }
    if (t.tool === "beliefs") {
      const rows = await vine.call<Row[]>(context, "beliefs", { limit: 30 });
      return { text: rows.length ? `The group holds ${rows.length} current ${rows.length === 1 ? "claim" : "claims"}.` : "Nothing is recorded yet.", steps: [{ tool: "beliefs", args: { limit: 30 }, result: rows }], items: rows.map((r) => ({ kind: "claim", text: String(r.text) })) };
    }
    if (t.tool === "review") {
      const r = await vine.call<Row>(context, "review", {});
      const items = [
        ...r.shaky.map((c: Row) => ({ kind: "rests on evidence that no longer stands", text: String(c.text) })),
        ...r.reopened.map((q: Row) => ({ kind: "question whose answer lapsed", text: String(q.text) })),
        ...r.assumptions.slice(0, 5).map((c: Row) => ({ kind: `nothing supports it, ${c.rests_on_it} rest on it`, text: String(c.text) })),
      ];
      return { text: items.length ? "These are worth another look." : "Nothing stands out: no claim rests on evidence that was replaced, withdrawn or contradicted.", steps: [{ tool: "review", args: {}, result: r }], items };
    }
    const made = await vine.call<Row>(context, t.tool, t.args);
    const how = Object.keys(LINKED).find((k) => t.args[k]?.length);
    const target = how ? t.found?.find((f) => f.id === t.args[how][0]) : undefined;
    return { text: (t.tool === "add_claim" ? "Recorded." : "Added to the open questions.") + (how && target ? ` ${LINKED[how]}: "${target.text}"` : ""), steps: [{ tool: t.tool, args: t.args, result: made }] };
  }

  async function send(text?: string) {
    const say = (text ?? draft).trim();
    if (!say || busy || !loaded) return;
    // The first message of a new chat is what makes it one worth keeping.
    if (!chatId) {
      const id = crypto.randomUUID();
      created.current = Date.now();
      setChatId(id);
      saveView(profile, context, { chat: id });
    }
    if (text === undefined) setDraft("");
    add({ from: "you", text: say });
    setBusy(true);
    setWorking([]);
    const t0 = performance.now();
    try {
      let reply: Reply | undefined;
      if (config.kind === "openai" && !noTools.current && spec) {
        try {
          reply = await asAgent(say, config);
        } catch (e) {
          if (!(e instanceof NoTools)) throw e;
          noTools.current = true;
        }
      }
      if (!reply) {
        await provider!.prepare((fraction, note) => setLoading({ value: Math.round(fraction * 100), note }));
        setLoading(undefined);
        reply = await asLoop(say);
      }
      add({ from: "vine", ...reply, seconds: Math.round((performance.now() - t0) / 100) / 10 });
    } catch (e) {
      setLoading(undefined);
      // Not the message's fault, and saying it again would only do the same: say what happened, with the way out.
      if (e instanceof GpuLost) add({ from: "vine", text: e.message, failed: true, gpu: true });
      else add({ from: "vine", text: `That didn't work: ${String((e as Error)?.message ?? e)}`, failed: true });
    } finally {
      setBusy(false);
      setWorking([]);
    }
  }

  /** The safety net for a lookup that found no answer, and for a "we don't know…" the model took as one. */
  async function addQuestion(m: Message) {
    setMessages((all) => all.map((x) => (x.id === m.id ? { ...x, offer: undefined } : x)));
    try {
      const args = { text: m.offer! };
      const made = await vine.call<Row>(context, "ask_question", args);
      add({ from: "vine", text: "Added to the open questions.", steps: [{ tool: "ask_question", args, result: made }] });
    } catch (e) {
      add({ from: "vine", text: `That didn't work: ${String((e as Error)?.message ?? e)}`, failed: true });
    }
  }

  /** vine's own view for a step, where it has one: what an agent's host would show in the chat. */
  const view = (s: Step) => {
    if (s.error) return null;
    const title = titles.get(s.tool) ?? s.tool;
    if (s.tool === "open_view") return <Graph vine={vine} context={context} />;
    if (s.tool === "conflicts" && Array.isArray(s.result) && s.result.length)
      return <Conflicts b={workerBridge(vine, context, viewData(context, s.tool, title, s.args, s.result), { wrap: { tool: s.tool, title }, say: (text) => void send(text) })} />;
    if (s.result && typeof s.result === "object" && "change" in s.result) return <Receipt b={workerBridge(vine, context, viewData(context, s.tool, title, s.args, s.result))} />;
    return null;
  };

  const remove = async (id: string) => {
    setDoomed(undefined);
    await deleteChat(id).catch((e) => setSaveError(String((e as Error)?.message ?? e)));
    if (id === chatId) await show(undefined);
    await relist();
  };
  const others = chats.filter((c) => c.id !== chatId).length;

  return (
    <VStack gap="md">
      <HStack gap="sm" align="center" justify="between" wrap>
        <Text tone="muted" style={small}>
          {chats.length === 0 ? "Chats with this context are saved in this browser." : `${chats.length} saved ${chats.length === 1 ? "chat" : "chats"} with this context, in this browser.`}
        </Text>
        <HStack gap="xs">
          {chats.length > 0 && (
            <Button variant="ghost" disabled={busy} aria-expanded={listing} onClick={() => setListing((v) => !v)}>
              {listing ? "Hide chats" : others ? `Chats (${chats.length})` : "Chats"}
            </Button>
          )}
          <Button variant="ghost" disabled={busy || !loaded || messages.length === 0} onClick={() => void show(undefined)}>
            <AddIcon /> New chat
          </Button>
        </HStack>
      </HStack>
      {saveError && <Alert tone="warning">This chat couldn't be saved in this browser: {saveError}</Alert>}
      {listing && (
        <VStack gap="xs" aria-label="Saved chats">
          {chats.map((c) => (
            <Block key={c.id} bordered radius="md" padding="sm" background={c.id === chatId ? "subtle" : "surface"}>
              <HStack gap="sm" align="center" justify="between">
                <VStack gap="none" style={{ minWidth: 0 }}>
                  <Text truncate>{c.title}</Text>
                  <Text tone="muted" style={small}>
                    {when(c.updated)}, {c.messages} {c.messages === 1 ? "message" : "messages"}
                    {c.id === chatId ? ", showing" : ""}
                  </Text>
                </VStack>
                <HStack gap="xs">
                  {c.id !== chatId && doomed !== c.id && (
                    <Button variant="ghost" disabled={busy} onClick={() => void show(c.id)}>
                      Open
                    </Button>
                  )}
                  {doomed === c.id ? (
                    <>
                      <Button variant="ghost" onClick={() => setDoomed(undefined)}>
                        Keep
                      </Button>
                      <Button variant="danger" disabled={busy} onClick={() => void remove(c.id)}>
                        Delete
                      </Button>
                    </>
                  ) : (
                    <Button variant="ghost" disabled={busy} aria-label={`Delete the chat "${c.title}"`} onClick={() => setDoomed(c.id)}>
                      <DeleteIcon />
                    </Button>
                  )}
                </HStack>
              </HStack>
            </Block>
          ))}
        </VStack>
      )}
      <ScrollBox maxHeight="60vh" aria-label="Conversation" tabIndex={0}>
        <VStack gap="sm">
          {messages.length === 0 && (
            <EmptyState icon={<ChatIcon />} title="Talk to this context" body={`Ask what the group knows, or tell it something to record. For example: "When is the release?" or "The venue is booked for 14 March."`} />
          )}
          {messages.map((m) => {
            const views = (m.steps ?? []).map((s, i) => ({ i, el: view(s) })).filter((v) => v.el);
            return (
              <HStack key={m.id} justify={m.from === "you" ? "end" : "start"}>
                {/* A reply that carries a view (a receipt, the graph) has no bubble of its own: a rounded card inside a rounded bubble reads as two frames. */}
                <Block
                  background={views.length ? "transparent" : m.from === "you" ? "subtle" : "surface"}
                  bordered={m.from === "vine" && !views.length}
                  radius="md"
                  padding={views.length ? "none" : "sm"}
                  maxWidth={views.length ? "100%" : "85%"}
                  width={views.length ? "100%" : undefined}
                >
                  <VStack gap="xs">
                    <Text tone={m.failed ? "error" : "primary"} style={{ whiteSpace: "pre-wrap" }}>
                      {m.text}
                    </Text>
                    {m.gpu && (
                      <HStack>
                        <Button variant="secondary" onClick={onSettings}>
                          Choose another way to chat
                        </Button>
                      </HStack>
                    )}
                    {m.items && m.items.length > 0 && (
                      <VStack gap="xxs">
                        {m.items.slice(0, 8).map((it, i) => (
                          <HStack key={i} gap="xs" align="baseline">
                            <Badge tone="neutral" variant="outline">
                              {it.kind}
                            </Badge>
                            <Text tone="secondary">{it.text}</Text>
                          </HStack>
                        ))}
                      </VStack>
                    )}
                    {views.map((v) => (
                      <div key={v.i}>{v.el}</div>
                    ))}
                    {m.offer && (
                      <HStack>
                        <Button variant="secondary" onClick={() => void addQuestion(m)}>
                          Add this to the open questions?
                        </Button>
                      </HStack>
                    )}
                    {m.steps?.map((s, i) => <ToolLine key={i} step={s} title={titles.get(s.tool) ?? s.tool} />)}
                    {m.from === "vine" && m.seconds !== undefined && (
                      <Text tone="muted" style={small}>
                        {m.seconds} s
                      </Text>
                    )}
                  </VStack>
                </Block>
              </HStack>
            );
          })}
          {busy && !loading && (
            <VStack gap="xxs">
              {working.map((w, i) => (
                <Text key={i} tone="muted" style={small}>
                  {w}
                </Text>
              ))}
              <Text tone="muted">Thinking…</Text>
            </VStack>
          )}
          <div ref={end} />
        </VStack>
      </ScrollBox>
      {loading && <Progress label="Loading the chat model" value={loading.value} note={loading.note} />}
      {/* Said before the first message, then it fades: each record's receipt says the same where it matters. */}
      <Motion.Presence show={messages.length === 0}>
        <div>
          <Alert tone="info" variant="tinted">
            {provider.label} decides what to do with each message. It can get that wrong: anything it records can be undone for ten seconds, and withdrawn after.
          </Alert>
        </div>
      </Motion.Presence>
      <HStack gap="sm" align="end">
        <Textarea
          label="Message"
          rows={2}
          autoResize
          fullWidth
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
          disabled={busy || !loaded}
        />
        <Button variant="primary" pending={busy} disabled={busy || !loaded || !draft.trim()} onClick={() => void send()}>
          <SendIcon /> Send
        </Button>
      </HStack>
    </VStack>
  );
}
