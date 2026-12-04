// Each person's avatar colour on the task screen (task.dc.html: pink, green, blue… circles with
// initials). Picked from the person's id, so someone has the same colour everywhere. The colours
// are the --color-avatar-N tokens in tokens.css, AA against the text on them in both themes.

export const AVATAR_COLOURS = 4;

/** 1 to AVATAR_COLOURS: the N of the person's --color-avatar-N token. */
export function avatarColour(personId: string): number {
  let hash = 0;
  for (const character of personId) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }
  return (hash % AVATAR_COLOURS) + 1;
}
