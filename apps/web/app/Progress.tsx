// How a download or a load is going: the bar, and under it a line of detail
// in small type that wraps instead of being cut off.
import { ProgressBar } from "@squonkstack/ui/progress-bar";
import { Text } from "@squonkstack/ui/text";
import { VStack } from "@squonkstack/ui/vstack";
import { tidyNote } from "./progress-note.js";

export function Progress({ label, value, note, done }: { label: string; value: number; note?: string; done?: boolean }) {
  return (
    <VStack gap="xxs">
      <ProgressBar value={value} label={label} showValue tone={done ? "success" : "primary"} />
      {note && (
        <Text tone="muted" style={{ fontSize: "var(--squonk-roles-type-small)", overflowWrap: "anywhere", fontVariantNumeric: "tabular-nums" }}>
          {tidyNote(note)}
        </Text>
      )}
    </VStack>
  );
}
