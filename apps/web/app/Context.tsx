// A context's own views: its claims, its open questions, and the people in
// it. These are the forms: everything chat does can be done here without a
// model.
import { Alert } from "@squonkstack/ui/alert";
import { Badge } from "@squonkstack/ui/badge";
import { Button } from "@squonkstack/ui/button";
import { Card } from "@squonkstack/ui/card";
import { Code } from "@squonkstack/ui/code";
import { EmptyState } from "@squonkstack/ui/empty-state";
import { Heading } from "@squonkstack/ui/heading";
import { HStack } from "@squonkstack/ui/hstack";
import { FieldRow } from "./narrow.js";
import { Split } from "@squonkstack/ui/split";
import { Text } from "@squonkstack/ui/text";
import { TextField } from "@squonkstack/ui/text-field";
import { VStack } from "@squonkstack/ui/vstack";
import { useState, type FormEvent } from "react";
import { Conflicts } from "../../src/views/Conflicts.js";
import { viewData, workerBridge } from "./bridge.js";
import type { Row, Vine } from "./vine.js";

/** What the tabs show, read again whenever the context changes. */
export interface ContextData {
  info: Row;
  /** Members found through the signalling relays whose links keep failing to connect: name and fingerprint. */
  unreachable: Row[];
  claims: Row[];
  questions: Row[];
  /** Pairs of current claims where one contradicts the other. */
  conflicts: Row[];
}

function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setError(undefined);
    try {
      await f();
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

/** One field and a button on a row: the field fills what the button leaves. */
function OneLine({ label, placeholder, action, pending, onSubmit }: { label: string; placeholder?: string; action: string; pending: boolean; onSubmit(text: string): Promise<unknown> }) {
  const [text, setText] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (t) void onSubmit(t).then(() => setText(""));
  };
  return (
    <form onSubmit={submit}>
      <FieldRow>
        <TextField label={label} placeholder={placeholder} value={text} onChange={(e) => setText(e.target.value)} fullWidth autoComplete="off" />
        <Button type="submit" variant="primary" pending={pending} disabled={pending || !text.trim()}>
          {action}
        </Button>
      </FieldRow>
    </form>
  );
}

const by = (r: Row) => `${r.recorded_by}, ${new Date(String(r.recorded_at)).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`;

export function Claims({ vine, context, data, refresh }: { vine: Vine; context: string; data: ContextData; refresh(): Promise<void> }) {
  const add = useAction();
  const search = useAction();
  const [found, setFound] = useState<{ query: string; rows: Row[] }>();
  return (
    <VStack gap="lg">
      <VStack gap="sm">
        <OneLine
          label="A claim"
          placeholder="One statement the group believes: a fact, a decision, a finding"
          action="Add claim"
          pending={add.busy}
          onSubmit={(text) => add.run(async () => (await vine.call(context, "add_claim", { text }), await refresh()))}
        />
        {add.error && <Alert tone="error">{add.error}</Alert>}
      </VStack>
      <VStack gap="sm">
        <OneLine
          label="Search"
          placeholder="Search claims and questions"
          action="Search"
          pending={search.busy}
          onSubmit={(query) => search.run(async () => setFound({ query, rows: await vine.call<Row[]>(context, "search", { query, limit: 8 }) }))}
        />
        {search.error && <Alert tone="error">{search.error}</Alert>}
        {found && (
          <Card variant="filled">
            <VStack gap="sm">
              <Split>
                <Heading level={3}>Results for "{found.query}"</Heading>
                <Button variant="ghost" onClick={() => setFound(undefined)}>
                  Clear
                </Button>
              </Split>
              {found.rows.length === 0 && <Text tone="muted">Nothing found.</Text>}
              {found.rows.map((r) => (
                <HStack key={r.id} gap="xs" align="baseline">
                  <Badge tone={r.kind === "question" ? "info" : "neutral"} variant="outline">
                    {r.kind}
                  </Badge>
                  <Text>{r.text}</Text>
                </HStack>
              ))}
            </VStack>
          </Card>
        )}
      </VStack>
      <VStack gap="sm">
        <Heading level={2}>Current claims</Heading>
        {data.claims.length === 0 ? (
          <EmptyState title="No claims yet" body="Add the first above, or tell the chat something the group has decided." />
        ) : (
          data.claims.map((c) => (
            <Card variant="outlined" key={c.id}>
              <VStack gap="xxs">
                <Text>{c.text}</Text>
                <Text tone="muted">{by(c)}</Text>
              </VStack>
            </Card>
          ))
        )}
      </VStack>
    </VStack>
  );
}

export function Questions({ vine, context, data, refresh }: { vine: Vine; context: string; data: ContextData; refresh(): Promise<void> }) {
  const ask = useAction();
  return (
    <VStack gap="lg">
      <VStack gap="sm">
        <OneLine
          label="A question"
          placeholder="Something the group still needs to find out"
          action="Ask"
          pending={ask.busy}
          onSubmit={(text) => ask.run(async () => (await vine.call(context, "ask_question", { text }), await refresh()))}
        />
        {ask.error && <Alert tone="error">{ask.error}</Alert>}
      </VStack>
      <VStack gap="sm">
        <Heading level={2}>Open questions</Heading>
        {data.questions.length === 0 ? (
          <EmptyState title="No open questions" body="A question stays open until a claim answers it." />
        ) : (
          data.questions.map((q) => (
            <Card variant="outlined" key={q.id}>
              <VStack gap="xxs">
                <Text>{q.text}</Text>
                <Text tone="muted">
                  {by(q)}
                  {q.replies ? `, ${q.replies} ${q.replies === 1 ? "reply" : "replies"}` : ""}
                </Text>
              </VStack>
            </Card>
          ))
        )}
      </VStack>
    </VStack>
  );
}

export function People({ vine, context, data, canInvite = true }: { vine: Vine; context: string; data: ContextData; canInvite?: boolean }) {
  const share = useAction();
  const [code, setCode] = useState<string>();
  const [copied, setCopied] = useState(false);
  const people: Row[] = data.info.people ?? [];
  const admin = data.info.you?.role === "admin";
  // Members who are online (found through the signalling relays) but whose links keep failing to connect.
  const blocked = new Set<string>(data.unreachable.map((u: Row) => String(u.fingerprint)));
  return (
    <VStack gap="lg">
      <VStack gap="sm">
        <Heading level={2}>People</Heading>
        {people.map((p) => (
          <Split key={p.fingerprint ?? p.name}>
            <HStack gap="xs" align="baseline">
              <Text>{p.name}</Text>
              <Text tone="muted">{p.role}</Text>
            </HStack>
            <Badge tone={p.removed_at ? "error" : p.name === data.info.you?.name ? "primary" : p.online ? "success" : blocked.has(p.fingerprint) ? "warning" : "neutral"} variant="dot">
              {p.removed_at ? "Removed" : p.name === data.info.you?.name ? "You" : p.online ? "Linked" : blocked.has(p.fingerprint) ? "Found, can't link" : "Not linked"}
            </Badge>
          </Split>
        ))}
      </VStack>
      {!canInvite && <Text tone="muted">The example isn't shared: everyone who opens it is the same person in it. Start a context of your own to invite people.</Text>}
      {canInvite && <VStack gap="sm">
        <Heading level={2}>Invite someone</Heading>
        <Text tone="secondary">A join code lets one person in. Send it to them; they paste it into their own Vine Context, in a browser or a terminal. This browser has to be open for the code to be answered.</Text>
        {admin ? (
          <HStack gap="sm">
            <Button pending={share.busy} onClick={() => void share.run(async () => (setCopied(false), setCode((await vine.host<Row>(context, "share", {})).code)))}>
              Make a join code
            </Button>
          </HStack>
        ) : (
          <Text tone="muted">Only an admin of this context can invite people.</Text>
        )}
        {share.error && <Alert tone="error">{share.error}</Alert>}
        {code && (
          <Card variant="filled">
            <VStack gap="sm">
              <Code block>{code}</Code>
              <HStack gap="sm" align="center">
                <Button variant="secondary" onClick={() => void navigator.clipboard.writeText(code).then(() => setCopied(true))}>
                  Copy
                </Button>
                {copied && <Text tone="success">Copied.</Text>}
              </HStack>
            </VStack>
          </Card>
        )}
      </VStack>}
    </VStack>
  );
}

/**
 * What needs settling: vine's own conflicts view (apps/src/views/Conflicts.tsx), the one an agent shows
 * in a chat. Its "ask my agent to help settle it" goes to this page's chat (`onAsk`).
 */
export function ConflictsTab({ vine, context, data, onAsk }: { vine: Vine; context: string; data: ContextData; onAsk(text: string): void }) {
  const tool = "conflicts";
  const title = "Conflicts";
  return <Conflicts b={workerBridge(vine, context, viewData(context, tool, title, {}, data.conflicts), { wrap: { tool, title }, say: onAsk })} />;
}
