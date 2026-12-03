// Loading for a time slider. While it is dragged, the graph follows it: at
// most one load every `ms`, for the latest moment asked for. When it is let go
// (or "Back to now" is pressed) the load goes at once. Only the reply to the
// newest load is shown, so a slow reply for an older moment never replaces a
// newer one.

export interface Scrubber {
  /** The slider moved to `at`: load it soon, at most once every `ms`. */
  move(at: number): void;
  /** Load `at` now (undefined means "now"), dropping any load still waiting. */
  now(at?: number): Promise<void>;
  /** Drop any waiting load and ignore replies still on their way (on unmount). */
  cancel(): void;
}

export function scrubber<T>(
  fetch: (at: number | undefined) => Promise<T>,
  on: { show: (v: T) => void; fail: (e: Error) => void; busy: (b: boolean) => void },
  ms = 150,
): Scrubber {
  let seq = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let next: number | undefined;
  const stop = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  const run = async (at: number | undefined) => {
    const mine = ++seq;
    on.busy(true);
    try {
      const v = await fetch(at);
      if (mine === seq) on.show(v);
    } catch (e) {
      if (mine === seq) on.fail(e as Error);
    } finally {
      if (mine === seq) on.busy(false);
    }
  };
  return {
    move(at) {
      next = at;
      if (timer === undefined)
        timer = setTimeout(() => {
          timer = undefined;
          void run(next);
        }, ms);
    },
    now(at) {
      stop();
      return run(at);
    },
    cancel() {
      stop();
      seq++;
    },
  };
}
