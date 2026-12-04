import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { asOfLabel, scrubber } from "../apps/src/views/scrub.js";

// The Explorer's time slider: the graph follows it while dragged, and only the
// newest load is shown.
describe("time slider loads", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const setup = () => {
    const calls: (number | undefined)[] = [];
    const replies = new Map<number | undefined, (v: string) => void>();
    const shown: string[] = [];
    const busy: boolean[] = [];
    const s = scrubber(
      (at) => {
        calls.push(at);
        return new Promise<string>((res) => replies.set(at, res));
      },
      { show: (v) => shown.push(v), fail: () => {}, busy: (b) => busy.push(b) },
      150,
    );
    return { s, calls, replies, shown, busy };
  };

  it("loads while the slider is dragged, at most once per interval, for the latest moment", () => {
    const { s, calls } = setup();
    s.move(10);
    s.move(20);
    s.move(30);
    expect(calls).toEqual([]);
    vi.advanceTimersByTime(150);
    expect(calls).toEqual([30]);
    s.move(40);
    vi.advanceTimersByTime(150);
    expect(calls).toEqual([30, 40]);
  });

  it("loads at once when let go, dropping the waiting load", () => {
    const { s, calls } = setup();
    s.move(10);
    void s.now(12);
    vi.advanceTimersByTime(500);
    expect(calls).toEqual([12]);
  });

  it("never lets a slow reply for an older moment replace a newer one", async () => {
    const { s, replies, shown, busy } = setup();
    const older = s.now(10);
    const newer = s.now(20);
    replies.get(20)!("graph at 20");
    await newer;
    replies.get(10)!("graph at 10");
    await older;
    expect(shown).toEqual(["graph at 20"]);
    expect(busy.at(-1)).toBe(false);
  });

  it("ignores replies after cancel", async () => {
    const { s, replies, shown } = setup();
    const p = s.now(10);
    s.cancel();
    replies.get(10)!("late");
    await p;
    expect(shown).toEqual([]);
  });
});

// The label beside the slider: a history that spans a minute (a live demo) has
// to show seconds, or every step reads the same.
describe("time slider label", () => {
  const t = Date.UTC(2026, 11, 3, 8, 25, 0);
  it("shows seconds when the history is short, so each step reads differently", () => {
    const a = asOfLabel(t, 60_000, "en-US", "UTC");
    const b = asOfLabel(t + 12_000, 60_000, "en-US", "UTC");
    expect(a).toBe("Dec 3, 2026, 8:25:00 AM");
    expect(b).toBe("Dec 3, 2026, 8:25:12 AM");
  });
  it("rounds to the minute when the history spans days", () => {
    expect(asOfLabel(t + 12_000, 9 * 86_400_000, "en-US", "UTC")).toBe("Dec 3, 2026, 8:25 AM");
  });
});
