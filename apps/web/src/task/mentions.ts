// @ mentions in a comment being written (plan Decision 5: the client sends the mentioned people's
// ids). The person types `@` and the start of a name, picks someone from the list, and the name is
// written out in full; whoever's `@name` is still in the text when it is sent is mentioned.

export type MentionedPerson = { id: string; name: string };

/** An `@` at the start of the text or after a space, then no space up to the caret. */
const TYPING_MENTION = /(?:^|\s)@([^\s@]*)$/;

/** The `@` word being typed right before the caret: where its `@` is and what follows it. */
export function mentionQueryAt(
  text: string,
  caret: number,
): { start: number; query: string } | null {
  const match = TYPING_MENTION.exec(text.slice(0, caret));
  if (!match) return null;
  const query = match[1]!;
  return { start: caret - query.length - 1, query };
}

/** The text with the typed `@` word (from `start` to `caret`) replaced by `@<name> `. */
export function insertMention(
  text: string,
  start: number,
  caret: number,
  name: string,
): { text: string; caret: number } {
  const mention = `@${name} `;
  return {
    text: text.slice(0, start) + mention + text.slice(caret),
    caret: start + mention.length,
  };
}

/** The ids of the picked people whose `@name` is still in the text, in picking order, once each. */
export function mentionedIds(text: string, picked: MentionedPerson[]): string[] {
  const ids: string[] = [];
  for (const person of picked) {
    if (ids.includes(person.id)) continue;
    if (text.includes(`@${person.name}`)) ids.push(person.id);
  }
  return ids;
}
