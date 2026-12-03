// What a context is for: its description, which `describe_context` sets for every member, as
// update_context's `purpose` and `save_all` do on a machine. Only an admin may change it.

/** As the host keeps it (core/members.ts cleanDescription): spaces run together, at most 500 characters, none for empty. */
export const DESCRIPTION_MAX = 500;
export const cleanTyped = (typed: string): string | null => typed.replace(/\s+/g, " ").trim().slice(0, DESCRIPTION_MAX) || null;

/**
 * The `describe_context` params for what was typed, or undefined when it says what the context already says.
 * Empty clears the description: the context then saves all claims and questions.
 */
export function describeParams(current: string | null | undefined, typed: string): { description: string | null } | undefined {
  const next = cleanTyped(typed);
  return next === (current ? cleanTyped(current) : null) ? undefined : { description: next };
}
