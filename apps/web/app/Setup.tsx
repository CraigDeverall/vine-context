// Set up: shown on a first visit, and again from Settings. It says what will
// run on this computer, what each part costs to download, and what this
// browser can do, before fetching anything. Each part stands on its own:
// search works by words until the sentence model is in, and every action
// works from the forms when there is no chat model.
import { Alert } from "@squonkstack/ui/alert";
import { Badge } from "@squonkstack/ui/badge";
import { Button } from "@squonkstack/ui/button";
import { Card } from "@squonkstack/ui/card";
import { Heading } from "@squonkstack/ui/heading";
import { HStack } from "@squonkstack/ui/hstack";
import { RadioGroup } from "@squonkstack/ui/radio";
import { Split } from "@squonkstack/ui/split";
import { Switch } from "@squonkstack/ui/switch";
import { Text } from "@squonkstack/ui/text";
import { TextField } from "@squonkstack/ui/text-field";
import { VStack } from "@squonkstack/ui/vstack";
import { useEffect, useState } from "react";
import type React from "react";
import { fit, lostAt, type Fit } from "../models/gpu.js";
import { LOCAL_MODELS, type ProviderConfig } from "../models/provider.js";
import { Progress } from "./Progress.js";
import { providerFor } from "./provider-cache.js";
import { gigabytes, runChecks, type Checks, type Settings } from "./settings.js";
import type { Vine } from "./vine.js";

type ChatChoice = (typeof LOCAL_MODELS)[number]["id"] | "server" | "none";
const EMBEDDER_BYTES = 34e6;
const RERANKER_BYTES = 5e6;
const MODEL_BYTES: Record<string, number> = { "Qwen3.5-0.8B-q4f16_1-MLC": 0.4e9, "Qwen3.5-2B-q4f16_1-MLC": 1.0e9, "gemma3-1b-it-q4f16_1-MLC": 0.6e9 };

interface Progress {
  label: string;
  value: number;
  note?: string;
  done?: boolean;
}

/**
 * `mode` "first" is the first visit: it introduces itself and can be skipped. "settings" is the same
 * choices inside Settings: no introduction, nothing to skip, and it says when it has saved.
 */
export function Setup({ vine, settings, onDone, mode = "first", name }: { vine: Vine; settings: Settings; onDone(s: Settings): void; mode?: "first" | "settings"; name?: React.ReactNode }) {
  const [saved, setSaved] = useState(false);
  const [checks, setChecks] = useState<Checks>();
  const [meaning, setMeaning] = useState(settings.meaning);
  const [rerank, setRerank] = useState(settings.rerank);
  const [choice, setChoice] = useState<ChatChoice>(settings.chat.kind === "webllm" ? (settings.chat.model as ChatChoice) : settings.chat.kind === "openai" ? "server" : "none");
  const [baseUrl, setBaseUrl] = useState(settings.chat.kind === "openai" ? settings.chat.baseUrl : "http://localhost:11434/v1");
  const [model, setModel] = useState(settings.chat.kind === "openai" ? settings.chat.model : "");
  const [apiKey, setApiKey] = useState(settings.chat.kind === "openai" ? (settings.chat.apiKey ?? "") : "");
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<Record<string, Progress>>({});
  const [error, setError] = useState<string>();

  useEffect(() => {
    void runChecks().then((c) => {
      setChecks(c);
      // A model that can't run here isn't left chosen: the person would only find out after the download.
      setChoice((now) => {
        const m = LOCAL_MODELS.find((x) => x.id === now);
        return m && fit(c.gpu, m.vramMb, lostAt(m.id)).state === "no" ? "none" : now;
      });
    });
  }, []);
  /** Whether each model offered for the browser can run on this computer's graphics. */
  const fits = Object.fromEntries(LOCAL_MODELS.map((m) => [m.id, checks ? fit(checks.gpu, m.vramMb, lostAt(m.id)) : ({ state: "ok" } as Fit)]));
  const anyLocal = LOCAL_MODELS.some((m) => fits[m.id]!.state !== "no");
  // The worker reports each file of a model as it arrives.
  useEffect(
    () =>
      vine.on((e) => {
        if (e.event !== "download" || typeof e.data.progress !== "number" || !String(e.data.file ?? "").endsWith(".onnx")) return;
        const which = e.data.model === "reranker" ? "reranker" : "embedder";
        setProgress((p) => ({ ...p, [which]: { ...p[which]!, value: Math.round(e.data.progress) } }));
      }),
    [vine],
  );

  const local = LOCAL_MODELS.find((m) => m.id === choice);
  const needs = (meaning ? EMBEDDER_BYTES : 0) + (meaning && rerank ? RERANKER_BYTES : 0) + (local ? MODEL_BYTES[local.id]! : 0);
  const tooBig = checks?.free !== undefined && needs > checks.free;
  const chat: ProviderConfig = local ? { kind: "webllm", model: local.id } : choice === "server" ? { kind: "openai", baseUrl: baseUrl.trim(), model: model.trim(), ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}) } : { kind: "none" };
  const serverIncomplete = choice === "server" && (!baseUrl.trim() || !model.trim());

  async function run() {
    setRunning(true);
    setError(undefined);
    const steps: Record<string, Progress> = {};
    if (meaning) steps.embedder = { label: "Search by meaning", value: 0 };
    if (meaning && rerank) steps.reranker = { label: "Reranker", value: 0 };
    if (chat.kind !== "none") steps.chat = { label: chat.kind === "webllm" ? `Chat model: ${local!.name}` : "Chat model server", value: 0 };
    setProgress(steps);
    const finish = (k: string, note?: string) => setProgress((p) => ({ ...p, [k]: { ...p[k]!, value: 100, done: true, note } }));
    try {
      if (meaning) {
        await vine.ask("prepare_models", { embedder: true, reranker: rerank });
        finish("embedder");
        if (rerank) finish("reranker");
      } else await vine.ask("set_rerank", { on: false });
      if (chat.kind !== "none") {
        await providerFor(chat)!.prepare((fraction, text) => setProgress((p) => ({ ...p, chat: { ...p.chat!, value: Math.round(fraction * 100), note: text } })));
        finish("chat", chat.kind === "openai" ? "The server answered." : undefined);
      }
      onDone({ done: true, meaning, rerank: meaning && rerank, chat });
      setRunning(false);
      setSaved(true);
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
      setRunning(false);
    }
  }

  return (
    <VStack gap="lg">
      {mode === "first" && (
        <VStack gap="xs">
          <Heading level={1}>Set up Vine Context in this browser</Heading>
          <Text tone="secondary">
            Vine Context runs on your computer. This page has no server behind it: your contexts are kept in this browser and shared straight with the people you invite. Setting up downloads the models it
            uses, once.
          </Text>
        </VStack>
      )}
      {name}

      <Card variant="outlined">
        <VStack gap="sm">
          <Heading level={2}>What this browser can do</Heading>
          {!checks ? (
            <Text tone="muted">Checking…</Text>
          ) : (
            <VStack gap="xs">
              <Split>
                <Text>Storage for your contexts</Text>
                <Badge tone={checks.storage ? "success" : "error"} variant="dot">
                  {checks.storage ? "Available" : "Not available"}
                </Badge>
              </Split>
              <Split>
                <Text>Space this page may use</Text>
                <Badge tone={tooBig ? "warning" : "neutral"} variant="dot">
                  {checks.free === undefined ? "Not reported" : `${gigabytes(checks.free)} free`}
                </Badge>
              </Split>
              <Split>
                <Text>Graphics for a chat model (WebGPU)</Text>
                <Badge tone={anyLocal ? "success" : "warning"} variant="dot">
                  {anyLocal ? "Available" : checks.webgpu ? "Not enough for a model" : "Not available"}
                </Badge>
              </Split>
            </VStack>
          )}
          {checks && !checks.storage && (
            <Alert tone="error" variant="tinted">
              This browser doesn't offer the private file storage Vine Context keeps your contexts in. Try a current Chrome, Edge, Safari or Firefox, outside private browsing.
            </Alert>
          )}
        </VStack>
      </Card>

      <Card variant="outlined">
        <VStack gap="sm">
          <Heading level={2}>Search</Heading>
          <Switch
            label="Search by meaning"
            helperText="A small sentence model, 34 MB. A question finds a claim that answers it even when they share no words. Off, search matches words only."
            checked={meaning}
            onChange={setMeaning}
            disabled={running}
          />
          <Switch
            label="Rerank results"
            helperText="A second small model, 5 MB, reads the question against each of the first twenty results and puts the best first. In tests on a real context the right claim came first 14 times of 20 with it, against 10 without. A search takes about a fifth of a second longer."
            checked={meaning && rerank}
            onChange={setRerank}
            disabled={running || !meaning}
          />
        </VStack>
      </Card>

      <Card variant="outlined">
        <VStack gap="sm">
          <Heading level={2}>Chat</Heading>
          <Text tone="secondary">Chat lets you talk to your context in plain words: ask what the group knows, or tell it something to record. Everything it does can also be done from the forms.</Text>
          {checks && !anyLocal && (
            <Alert tone="info" variant="tinted">
              This computer's graphics can't run a chat model in the browser. Search by meaning and the reranker don't need them: they run on the processor. For chat, use a model server, or the forms.
            </Alert>
          )}
          <RadioGroup<ChatChoice>
            name="chat-model"
            aria-label="Chat model"
            value={choice}
            onChange={setChoice}
            options={[
              ...LOCAL_MODELS.map((m) => ({
                value: m.id as ChatChoice,
                label: `${m.name}, in this browser`,
                helperText: `${fits[m.id]!.why ? `${fits[m.id]!.state === "no" ? "Can't run here" : "May not run here"}: ${fits[m.id]!.why} ` : ""}${m.download} to download. ${m.tested} About ${m.seconds} seconds a reply.`,
                disabled: running || fits[m.id]!.state === "no",
              })),
              { value: "server" as ChatChoice, label: "A model server", helperText: "Ollama, LM Studio or llama.cpp on your computer, or a hosted model with a key. Anything that speaks OpenAI's chat API.", disabled: running },
              { value: "none" as ChatChoice, label: "No chat", helperText: "Use the forms. You can turn chat on later in Settings.", disabled: running },
            ]}
          />
          <Text tone="secondary">
            A model that runs in the browser is a small one. For the best results, use Vine Context from your own AI agent (such as Claude, Codex or GitHub Copilot), or connect a stronger model as a model server.
          </Text>
          {choice === "server" && (
            <VStack gap="sm">
              <TextField label="Address" helperText="The server's base address, ending in /v1." value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} fullWidth disabled={running} />
              <TextField label="Model" helperText="The model's name on that server." value={model} onChange={(e) => setModel(e.target.value)} fullWidth disabled={running} />
              <TextField
                label="Key"
                type="password"
                autoComplete="off"
                helperText="Only for a hosted model. It is kept in this browser and sent only to the address above. What you say in chat goes to that address too."
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                fullWidth
                disabled={running}
              />
            </VStack>
          )}
        </VStack>
      </Card>

      {tooBig && (
        <Alert tone="warning" title="Not enough space">
          These choices need about {gigabytes(needs)} and this page may use {gigabytes(checks!.free!)}. Free some disk space, or choose a smaller chat model.
        </Alert>
      )}
      {error && (
        <Alert tone="error" title="Set up didn't finish">
          {error} What was downloaded is kept; press the button again to carry on.
        </Alert>
      )}
      {Object.keys(progress).length > 0 && (
        <Card variant="filled">
          <VStack gap="sm">
            {Object.entries(progress).map(([k, p]) => (
              <Progress key={k} label={p.label} value={p.value} note={p.note} done={p.done} />
            ))}
          </VStack>
        </Card>
      )}

      <HStack gap="sm" justify="end">
        {mode === "first" && (
          <Button variant="ghost" disabled={running} onClick={() => onDone({ done: true, meaning: false, rerank: false, chat: { kind: "none" } })}>
            Skip for now
          </Button>
        )}
        {mode === "settings" && saved && !running && <Text tone="success">Saved.</Text>}
        <Button variant="primary" pending={running} disabled={running || serverIncomplete || (checks ? !checks.storage : true)} onClick={() => (setSaved(false), void run())}>
          {mode === "settings" ? "Save search and chat" : needs > 0 ? `Set up (${needs >= 1e9 ? gigabytes(needs) : `${Math.round(needs / 1e6)} MB`})` : "Set up"}
        </Button>
      </HStack>
    </VStack>
  );
}
