// Chat with a context. The model decides what a message is and what to do
// about it (models/chat.ts); this panel makes the tool call, shows what was
// done, and lets a write be taken back while vine still holds it.
import { Alert } from "@squonkstack/ui/alert";
import { Badge } from "@squonkstack/ui/badge";
import { Block } from "@squonkstack/ui/block";
import { Button } from "@squonkstack/ui/button";
import { EmptyState } from "@squonkstack/ui/empty-state";
import { HStack } from "@squonkstack/ui/hstack";
import { ChatIcon, SendIcon, UndoIcon } from "@squonkstack/ui/icon";
import { Motion } from "@squonkstack/ui/motion";
import { ProgressBar } from "@squonkstack/ui/progress-bar";
import { ScrollBox } from "@squonkstack/ui/scroll-box";
import { Text } from "@squonkstack/ui/text";
import { Textarea } from "@squonkstack/ui/textarea";
import { VStack } from "@squonkstack/ui/vstack";
import { useEffect, useRef, useState } from "react";
import { APP_OPTIONS, asItems, SEARCH_LIMIT, turn, type Notebook, type Tool } from "../models/chat.js";
import type { ProviderConfig } from "../models/provider.js";
import { providerFor } from "./provider-cache.js";
import type { Row, Vine } from "./vine.js";

interface Message {
  id: number;
  from: "you" | "vine";
  text: string;
  /** What vine did for this reply, in a few words. */
  did?: string;
  /** Items shown under the reply. */
  items?: { kind: string; text: string }[];
  /** A write that can still be taken back: the change's id, and when it leaves this browser. */
  undo?: { change: string; until: number };
  undone?: boolean;
  /** A lookup that found no answer: what was asked, to add to the open questions if the person wants. */
  offer?: string;
  failed?: boolean;
  seconds?: number;
}

const DID: Record<Tool, string> = {
  search: "Searched the context",
  add_claim: "Recorded a claim",
  ask_question: "Recorded an open question",
  beliefs: "Listed what the group believes",
  review: "Checked what needs another look",
  answer: "",
};
const LINKED: Record<string, string> = { answers: "It answers", replaces: "It replaces", supports: "It supports" };


export function Chat({ vine, context, config, onSettings }: { vine: Vine; context: string; config: ProviderConfig; onSettings(): void }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState<{ value: number; note: string }>();
  const [, tick] = useState(0);
  const nextId = useRef(1);
  const end = useRef<HTMLDivElement>(null);
  const provider = providerFor(config);

  // In braces: newer browsers return a Promise from scrollIntoView, and an effect must return nothing or a cleanup.
  useEffect(() => {
    void end.current?.scrollIntoView({ block: "nearest" });
  }, [messages, busy]);
  // Undo is offered only while the write is held: look again each second.
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);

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

  async function send() {
    const say = draft.trim();
    if (!say || busy) return;
    setDraft("");
    add({ from: "you", text: say });
    setBusy(true);
    const t0 = performance.now();
    try {
      await provider!.prepare((fraction, note) => setLoading({ value: Math.round(fraction * 100), note: note.slice(0, 90) }));
      setLoading(undefined);
      const t = await turn(provider!, say, notebook, APP_OPTIONS);
      const seconds = () => Math.round((performance.now() - t0) / 100) / 10;
      if (t.tool === "answer") add({ from: "vine", text: t.reply || "Hello.", seconds: seconds() });
      else if (t.tool === "search")
        add({ from: "vine", text: t.reply || "The context doesn't have that yet.", did: `${DID.search} for "${t.args.query}"`, items: (t.found ?? []).map((f) => ({ kind: f.kind, text: f.text })), offer: t.unanswered ? say : undefined, seconds: seconds() });
      else if (t.tool === "beliefs") {
        const rows = await vine.call<Row[]>(context, "beliefs", { limit: 30 });
        add({ from: "vine", text: rows.length ? `The group holds ${rows.length} current ${rows.length === 1 ? "claim" : "claims"}.` : "Nothing is recorded yet.", did: DID.beliefs, items: rows.map((r) => ({ kind: "claim", text: String(r.text) })), seconds: seconds() });
      } else if (t.tool === "review") {
        const r = await vine.call<Row>(context, "review", {});
        const items = [
          ...r.shaky.map((c: Row) => ({ kind: "rests on evidence that no longer stands", text: String(c.text) })),
          ...r.reopened.map((q: Row) => ({ kind: "question whose answer lapsed", text: String(q.text) })),
          ...r.assumptions.slice(0, 5).map((c: Row) => ({ kind: `nothing supports it, ${c.rests_on_it} rest on it`, text: String(c.text) })),
        ];
        add({ from: "vine", text: items.length ? "These are worth another look." : "Nothing stands out: no claim rests on evidence that was replaced, withdrawn or contradicted.", did: DID.review, items, seconds: seconds() });
      } else {
        const made = await vine.call<Row>(context, t.tool, t.args);
        const how = Object.keys(LINKED).find((k) => t.args[k]?.length);
        const target = how ? t.found?.find((f) => f.id === t.args[how][0]) : undefined;
        add({
          from: "vine",
          text: t.tool === "add_claim" ? `Recorded: ${t.args.text}` : `Added to the open questions: ${t.args.text}`,
          did: DID[t.tool] + (how && target ? `. ${LINKED[how]}: "${target.text}"` : ""),
          undo: made?.change ? { change: String(made.change), until: Date.parse(String(made.shared_at)) } : undefined,
          seconds: seconds(),
        });
      }
    } catch (e) {
      setLoading(undefined);
      add({ from: "vine", text: `That didn't work: ${String((e as Error)?.message ?? e)}`, failed: true });
    } finally {
      setBusy(false);
    }
  }

  /** The safety net for a lookup that found no answer, and for a "we don't know…" the model took as one. */
  async function addQuestion(m: Message) {
    setMessages((all) => all.map((x) => (x.id === m.id ? { ...x, offer: undefined } : x)));
    try {
      const made = await vine.call<Row>(context, "ask_question", { text: m.offer! });
      add({ from: "vine", text: `Added to the open questions: ${m.offer}`, did: DID.ask_question, undo: made?.change ? { change: String(made.change), until: Date.parse(String(made.shared_at)) } : undefined });
    } catch (e) {
      add({ from: "vine", text: `That didn't work: ${String((e as Error)?.message ?? e)}`, failed: true });
    }
  }

  async function undo(m: Message) {
    try {
      await vine.host(context, "take_back", { id: m.undo!.change });
      setMessages((all) => all.map((x) => (x.id === m.id ? { ...x, undone: true, undo: undefined } : x)));
    } catch (e) {
      add({ from: "vine", text: `It couldn't be taken back: ${String((e as Error)?.message ?? e)}`, failed: true });
    }
  }

  return (
    <VStack gap="md">
      <ScrollBox maxHeight="60vh" aria-label="Conversation" tabIndex={0}>
        <VStack gap="sm">
          {messages.length === 0 && (
            <EmptyState icon={<ChatIcon />} title="Talk to this context" body={`Ask what the group knows, or tell it something to record. For example: "When is the release?" or "The venue is booked for 14 March."`} />
          )}
          {messages.map((m) => (
            <HStack key={m.id} justify={m.from === "you" ? "end" : "start"}>
              <Block background={m.from === "you" ? "subtle" : "surface"} bordered={m.from === "vine"} radius="md" padding="sm" maxWidth="85%">
                <VStack gap="xs">
                  <Text tone={m.failed ? "error" : "primary"}>{m.text}</Text>
                  {m.items && m.items.length > 0 && (
                    <VStack gap="xxs">
                      {m.items.map((it, i) => (
                        <HStack key={i} gap="xs" align="baseline">
                          <Badge tone="neutral" variant="outline">
                            {it.kind}
                          </Badge>
                          <Text tone="secondary">{it.text}</Text>
                        </HStack>
                      ))}
                    </VStack>
                  )}
                  {m.offer && (
                    <HStack>
                      <Button variant="secondary" onClick={() => void addQuestion(m)}>
                        Add this to the open questions?
                      </Button>
                    </HStack>
                  )}
                  {(m.did || m.undo || m.undone) && (
                    <HStack gap="sm" align="center" wrap>
                      {m.did && (
                        <Text tone="muted">
                          {m.did}
                          {m.seconds ? `, ${m.seconds} s` : ""}
                        </Text>
                      )}
                      {m.undone && <Badge tone="warning">Taken back</Badge>}
                      {m.undo && m.undo.until > Date.now() && (
                        <Button variant="ghost" onClick={() => void undo(m)}>
                          <UndoIcon /> Undo ({Math.max(1, Math.ceil((m.undo.until - Date.now()) / 1000))} s)
                        </Button>
                      )}
                    </HStack>
                  )}
                </VStack>
              </Block>
            </HStack>
          ))}
          {busy && !loading && <Text tone="muted">Thinking…</Text>}
          <div ref={end} />
        </VStack>
      </ScrollBox>
      {loading && <ProgressBar value={loading.value} label="Loading the chat model" showValue />}
      {loading?.note && (
        <Text tone="muted" truncate>
          {loading.note}
        </Text>
      )}
      {/* Said before the first message, then it fades: Undo on each reply says the same where it matters. */}
      <Motion.Presence show={messages.length === 0}>
        <div>
          <Alert tone="info" variant="tinted">
            {provider.label} decides what each message is. It can get that wrong: anything it records can be undone for ten seconds, and withdrawn after.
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
          disabled={busy}
        />
        <Button variant="primary" pending={busy} disabled={busy || !draft.trim()} onClick={() => void send()}>
          <SendIcon /> Send
        </Button>
      </HStack>
    </VStack>
  );
}
