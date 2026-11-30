// What a context saves. By default it saves all claims and questions, whatever
// they are about. Its admins can limit it to a topic, and then it saves only
// the ones about that topic. The topic is the context's description (the
// `describe` change), so a context with no description is one that saves
// everything, and older versions of vine read the same log the same way.

/** One sentence for an agent: what belongs in a context with this topic (or none). */
export function savesLine(topic: string | null | undefined): string {
  return topic
    ? `It saves only claims and questions about this topic: ${topic}`
    : "It saves all claims and questions, whatever the subject: record every decision, fact and open question that comes up in the chat.";
}

/** The same in a few words, for a list of contexts. */
export function savesShort(topic: string | null | undefined): string {
  return topic ? `only about: ${topic}` : "saves all claims and questions";
}
