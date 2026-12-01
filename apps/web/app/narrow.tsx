// What changes on a phone-width screen: rows that hold a field and a button
// stack, and a row of tabs keeps the selected one in view.
import { HStack } from "@squonkstack/ui/hstack";
import { VStack } from "@squonkstack/ui/vstack";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";

const NARROW = "(max-width: 520px)";

/** Whether the page is as narrow as a phone held upright. */
export function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => matchMedia(NARROW).matches);
  useEffect(() => {
    const m = matchMedia(NARROW);
    const on = () => setNarrow(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return narrow;
}

/** A field with its button beside it, or under it where there isn't the room. */
export function FieldRow({ children }: { children: ReactNode }) {
  const narrow = useNarrow();
  if (!narrow)
    return (
      <HStack gap="sm" align="end">
        {children}
      </HStack>
    );
  const [field, ...rest] = Array.isArray(children) ? children : [children];
  return (
    <VStack gap="sm">
      {field}
      <HStack gap="sm" justify="end">
        {rest}
      </HStack>
    </VStack>
  );
}

const HIDDEN: CSSProperties = { position: "absolute", width: 1, height: 1, margin: -1, padding: 0, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap", border: 0 };

/** A tab's name, which on a narrow screen is shown only for the tab that is open; the others keep it for a screen reader. */
export function TabLabel({ children, shown }: { children: ReactNode; shown: boolean }) {
  return shown ? <>{children}</> : <span style={HIDDEN}>{children}</span>;
}

/** Slides each row of tabs along so its selected tab is on screen, whenever the selected tab changes. */
export function useSelectedTabInView() {
  useEffect(() => {
    const slide = () => {
      for (const tab of document.querySelectorAll<HTMLElement>('[role="tab"][aria-selected="true"]')) {
        const list = tab.closest<HTMLElement>('[role="tablist"]');
        if (!list || list.scrollWidth <= list.clientWidth) continue;
        const a = tab.getBoundingClientRect();
        const b = list.getBoundingClientRect();
        if (a.left < b.left || a.right > b.right) list.scrollTo({ left: list.scrollLeft + a.left - b.left - (b.width - a.width) / 2 });
      }
    };
    // Watches the tabs themselves: one is chosen by a click, a key, or the page (a view that hands a request to the chat).
    const watch = new MutationObserver(slide);
    watch.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["aria-selected"] });
    return () => watch.disconnect();
  }, []);
}
