// Which model the chat uses, chosen in one place: Set up, Settings, and the
// dialog the chat's own "Model" button opens.
//
// Three choices. The one put first is the person's own model, reached with an
// address and a key that are kept in this browser: it can use the context's
// tools itself, and replies far better than anything that fits in a tab. The
// second is one small model that runs in the browser, for trying the chat with
// nothing to sign up for: the lightest that this computer's graphics can run.
// The third is no chat.
import { Alert } from "@squonkstack/ui/alert";
import { Button } from "@squonkstack/ui/button";
import { HStack } from "@squonkstack/ui/hstack";
import { LockIcon } from "@squonkstack/ui/icon";
import { Modal } from "@squonkstack/ui/modal";
import { RadioGroup } from "@squonkstack/ui/radio";
import { Text } from "@squonkstack/ui/text";
import { TextField } from "@squonkstack/ui/text-field";
import { VStack } from "@squonkstack/ui/vstack";
import { useEffect, useState } from "react";
import { fit, lostAt } from "../models/gpu.js";
import { LOCAL_MODELS, type ProviderConfig } from "../models/provider.js";
import { Progress } from "./Progress.js";
import { providerFor } from "./provider-cache.js";
import { runChecks, type Checks } from "./settings.js";

type LocalModel = (typeof LOCAL_MODELS)[number];
export type ChatChoice = "server" | "browser" | "none";

/** What the form holds while it is being filled in. */
export interface ChatDraft {
  choice: ChatChoice;
  /** The in-browser model this browser was already set up with, if any: it stays the one offered. */
  kept?: string;
  baseUrl: string;
  model: string;
  apiKey: string;
}

/** Download sizes, for saying what Set up will fetch. */
export const MODEL_BYTES: Record<string, number> = { "Qwen3.5-0.8B-q4f16_1-MLC": 0.4e9, "Qwen3.5-2B-q4f16_1-MLC": 1.0e9, "gemma3-1b-it-q4f16_1-MLC": 0.6e9 };

/** The in-browser models offered, lightest download first; the second is for graphics the first won't run on. */
const LIGHTEST: LocalModel[] = [LOCAL_MODELS[0], LOCAL_MODELS[2]];

/**
 * The one model offered for running in the browser: what this browser already uses, or else the
 * lightest that its graphics can run (the lightest of all while that isn't known, or if none can).
 */
export function browserModel(checks: Checks | undefined, kept?: string): LocalModel {
  const saved = LOCAL_MODELS.find((m) => m.id === kept);
  if (saved) return saved;
  return (checks && LIGHTEST.find((m) => fit(checks.gpu, m.vramMb, lostAt(m.id)).state !== "no")) || LIGHTEST[0]!;
}

/** Whether the model offered can run here: "no" means the choice is turned off. */
export const browserFit = (checks: Checks | undefined, m: LocalModel) => (checks ? fit(checks.gpu, m.vramMb, lostAt(m.id)) : { state: "ok" as const, why: undefined });

/** Places a model with a key is usually had from, to fill the address in. */
const PRESETS = [
  { name: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-5.4-mini", hint: "gpt-5.4-mini" },
  { name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", model: "", hint: "openai/gpt-5.4-mini" },
  { name: "Ollama", baseUrl: "http://localhost:11434/v1", model: "", hint: "llama3.2" },
  { name: "LM Studio", baseUrl: "http://localhost:1234/v1", model: "", hint: "The name LM Studio shows" },
] as const;

export function draftOf(chat: ProviderConfig): ChatDraft {
  if (chat.kind === "openai") return { choice: "server", baseUrl: chat.baseUrl, model: chat.model, apiKey: chat.apiKey ?? "" };
  return { choice: chat.kind === "webllm" ? "browser" : "none", ...(chat.kind === "webllm" ? { kept: chat.model } : {}), baseUrl: PRESETS[0].baseUrl, model: PRESETS[0].model, apiKey: "" };
}

export function configOf(d: ChatDraft, checks: Checks | undefined): ProviderConfig {
  if (d.choice === "browser") return { kind: "webllm", model: browserModel(checks, d.kept).id };
  if (d.choice === "server") return { kind: "openai", baseUrl: d.baseUrl.trim(), model: d.model.trim(), ...(d.apiKey.trim() ? { apiKey: d.apiKey.trim() } : {}) };
  return { kind: "none" };
}

/** Your own model was chosen, and its address or name is still missing. */
export const incomplete = (d: ChatDraft) => d.choice === "server" && (!d.baseUrl.trim() || !d.model.trim());

/** The choice itself, and the address, model and key when it is your own model. */
export function ChatModelFields({ draft, onChange, checks, disabled = false }: { draft: ChatDraft; onChange(d: ChatDraft): void; checks?: Checks; disabled?: boolean }) {
  const small = browserModel(checks, draft.kept);
  const smallFit = browserFit(checks, small);
  const preset = PRESETS.find((p) => p.baseUrl === draft.baseUrl.trim());
  // A model that can't run here isn't left chosen: the person would only find out after the download.
  useEffect(() => {
    if (draft.choice === "browser" && smallFit.state === "no") onChange({ ...draft, choice: "none" });
    // Only when what this computer can run becomes known.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [smallFit.state]);
  return (
    <VStack gap="sm">
      <RadioGroup<ChatChoice>
        name="chat-model"
        aria-label="Chat model"
        value={draft.choice}
        onChange={(choice) => onChange({ ...draft, choice })}
        options={[
          {
            value: "server",
            label: "Your own model, with a key (recommended)",
            helperText: "A hosted model such as OpenAI's, or a model server on your computer such as Ollama. It reads and records to the context by itself, and replies far better than a model that fits in a browser tab.",
            disabled,
          },
          {
            value: "browser",
            label: `${small.name}, in this browser`,
            helperText: `${smallFit.why ? `${smallFit.state === "no" ? "Can't run here" : "May not run here"}: ${smallFit.why} ` : ""}A small model, to try the chat with nothing to sign up for. ${small.download} to download, and about ${small.seconds} seconds a reply. Nothing you say leaves this browser.`,
            disabled: disabled || smallFit.state === "no",
          },
          { value: "none", label: "No chat", helperText: "Use the forms. Everything chat does can be done from them.", disabled },
        ]}
      />
      {draft.choice === "server" && (
        <VStack gap="sm">
          <HStack gap="xs" align="center" wrap>
            <Text tone="muted">Fill in for</Text>
            {PRESETS.map((p) => (
              <Button key={p.name} variant={preset === p ? "secondary" : "ghost"} aria-pressed={preset === p} disabled={disabled} onClick={() => onChange({ ...draft, baseUrl: p.baseUrl, model: p.model })}>
                {p.name}
              </Button>
            ))}
          </HStack>
          <TextField label="Address" helperText="The server's base address, ending in /v1. Anything that speaks OpenAI's chat API works." value={draft.baseUrl} onChange={(e) => onChange({ ...draft, baseUrl: e.target.value })} fullWidth disabled={disabled} autoComplete="off" />
          <TextField label="Model" placeholder={preset?.hint} helperText="The model's name on that server." value={draft.model} onChange={(e) => onChange({ ...draft, model: e.target.value })} fullWidth disabled={disabled} autoComplete="off" />
          <TextField label="API key" type="password" autoComplete="off" helperText="For a hosted model. A model server on your own computer usually needs none." value={draft.apiKey} onChange={(e) => onChange({ ...draft, apiKey: e.target.value })} fullWidth disabled={disabled} />
          <HStack gap="xs" align="start">
            <Text as="span" tone="muted">
              <LockIcon />
            </Text>
            <Text tone="muted">The address and key are kept in this browser only, and the key is sent only to that address. What you say in chat goes to that address too.</Text>
          </HStack>
        </VStack>
      )}
    </VStack>
  );
}

/** The chat's model, changed from the chat itself: checked (or fetched) before it is saved. */
export function ChatModelDialog({ open, chat, onClose, onSave }: { open: boolean; chat: ProviderConfig; onClose(): void; onSave(chat: ProviderConfig): void }) {
  const [draft, setDraft] = useState(() => draftOf(chat));
  const [checks, setChecks] = useState<Checks>();
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ value: number; note?: string }>();
  const [error, setError] = useState<string>();
  // Each time it opens, it starts from what is in use.
  useEffect(() => {
    if (!open) return;
    // With chat off, it opens on the choice it recommends.
    setDraft(chat.kind === "none" ? { ...draftOf(chat), choice: "server" } : draftOf(chat));
    setError(undefined);
    setProgress(undefined);
    void runChecks().then(setChecks);
    // `chat` is read as the dialog opens, not followed while it is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const next = configOf(draft, checks);
  const save = async () => {
    setRunning(true);
    setError(undefined);
    try {
      if (next.kind !== "none") {
        setProgress({ value: 0 });
        await providerFor(next)!.prepare((fraction, note) => setProgress({ value: Math.round(fraction * 100), note }));
      }
      onSave(next);
      onClose();
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      setRunning(false);
      setProgress(undefined);
    }
  };

  return (
    <Modal className="vine-modal"
      open={open}
      onClose={running ? undefined : onClose}
      title="Chat model"
      size="md"
      footer={
        <HStack gap="sm" justify="end">
          <Button variant="ghost" disabled={running} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" pending={running} disabled={running || incomplete(draft)} onClick={() => void save()}>
            {next.kind === "openai" ? "Check and use it" : next.kind === "webllm" ? "Use it" : "Turn chat off"}
          </Button>
        </HStack>
      }
    >
      <VStack gap="sm">
        <ChatModelFields draft={draft} onChange={setDraft} checks={checks} disabled={running} />
        {progress && <Progress label={next.kind === "webllm" ? "Loading the chat model" : "Asking the server"} value={progress.value} note={progress.note} />}
        {error && (
          <Alert tone="error" title="That model can't be used yet">
            {error}
          </Alert>
        )}
      </VStack>
    </Modal>
  );
}
