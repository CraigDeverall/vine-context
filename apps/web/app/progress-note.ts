// The line under a progress bar, in a few short facts.
const megabytes = (mb: number) => (mb >= 1000 ? `${(mb / 1000).toFixed(1)} GB` : `${Math.round(mb)} MB`);

/**
 * WebLLM reports a load as a sentence ("Fetching param cache[9/11]: 370MB fetched. 91% completed, 36 secs elapsed.
 * It can take a while when we first visit a page to populate the cache. Later refreshes will become faster.").
 * The bar already says the percentage, so this keeps the rest as a few short facts. Anything else is shown as it came.
 */
export function tidyNote(note: string): string {
  const m = /^(Fetching|Loading)[^[]*\[(\d+)\/(\d+)\]/i.exec(note);
  if (!m) return note.trim();
  const [, verb, part, parts] = m;
  const mb = /(\d+(?:\.\d+)?)\s*MB (?:fetched|loaded)/i.exec(note)?.[1];
  const secs = /(\d+)\s*secs? elapsed/i.exec(note)?.[1];
  return [
    `${verb!.toLowerCase() === "fetching" ? "Downloading" : "Loading from this browser"}: part ${part} of ${parts}`,
    ...(mb ? [megabytes(Number(mb))] : []),
    ...(secs ? [`${secs} s`] : []),
  ].join(" · ");
}
