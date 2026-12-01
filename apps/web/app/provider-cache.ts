// One provider per configuration, so the model Set up loaded is the one chat uses.
import { makeProvider, type ChatProvider, type ProviderConfig } from "../models/provider.js";

const made = new Map<string, ChatProvider | undefined>();

export function providerFor(config: ProviderConfig): ChatProvider | undefined {
  const key = JSON.stringify(config);
  if (!made.has(key)) made.set(key, makeProvider(config));
  return made.get(key);
}
