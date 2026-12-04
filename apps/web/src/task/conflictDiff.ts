// Bounded block/word diffs for focused conflict previews; HTML is parsed, never injected.
export type DiffPart = { kind: 'equal' | 'removed' | 'added'; text: string };

/** Shared prefixes/suffixes are cheap; bound the remaining LCS matrix for long descriptions. */
export function sequenceDiff(before: string[], after: string[]): DiffPart[] {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let end = 0;
  while (
    end < before.length - start &&
    end < after.length - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  )
    end++;
  const left = before.slice(start, before.length - end);
  const right = after.slice(start, after.length - end);
  const parts: DiffPart[] = [];
  const add = (kind: DiffPart['kind'], text: string) => {
    if (!text) return;
    parts.push({ kind, text });
  };
  for (const text of before.slice(0, start)) add('equal', text);
  const columns = right.length + 1;
  if ((left.length + 1) * columns > 250_000) {
    for (const text of left) add('removed', text);
    for (const text of right) add('added', text);
  } else {
    const lengths = new Uint32Array((left.length + 1) * columns);
    for (let i = left.length - 1; i >= 0; i--) {
      for (let j = right.length - 1; j >= 0; j--) {
        lengths[i * columns + j] =
          left[i] === right[j]
            ? 1 + lengths[(i + 1) * columns + j + 1]!
            : Math.max(lengths[(i + 1) * columns + j]!, lengths[i * columns + j + 1]!);
      }
    }
    let i = 0;
    let j = 0;
    while (i < left.length || j < right.length) {
      if (i < left.length && j < right.length && left[i] === right[j]) {
        add('equal', left[i++]!);
        j++;
      } else if (
        j < right.length &&
        (i === left.length || lengths[i * columns + j + 1]! > lengths[(i + 1) * columns + j]!)
      ) {
        add('added', right[j++]!);
      } else add('removed', left[i++]!);
    }
  }
  for (const text of before.slice(before.length - end)) add('equal', text);
  return parts;
}

/** Small context around highlighted words, without the rest of an unchanged passage. */
export function focusedTextDiff(before: string, after: string): DiffPart[] {
  if (before === after) return [];
  const words = (text: string) => text.match(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) ?? [];
  const combined: DiffPart[] = [];
  for (const part of sequenceDiff(words(before), words(after))) {
    const last = combined.at(-1);
    if (last?.kind === part.kind) last.text += part.text;
    else combined.push({ ...part });
  }
  return combined.map((part, index) => {
    if (part.kind !== 'equal' || part.text.length <= 80) return part;
    if (index === 0) return { ...part, text: `…${part.text.slice(-35)}` };
    if (index === combined.length - 1) return { ...part, text: `${part.text.slice(0, 35)}…` };
    return { ...part, text: `${part.text.slice(0, 35)} … ${part.text.slice(-35)}` };
  });
}

function descriptionBlocks(html: string): string[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const blocks: string[] = [];
  const visit = (node: Node, listTag?: string) => {
    if (node.nodeType === Node.TEXT_NODE) {
      if (node.textContent?.trim()) {
        const paragraph = doc.createElement('p');
        paragraph.textContent = node.textContent;
        blocks.push(paragraph.outerHTML);
      }
      return;
    }
    if (!(node instanceof Element)) return;
    if (['DIV', 'UL', 'OL'].includes(node.tagName)) {
      for (const child of node.childNodes) visit(child, node.tagName);
    } else if (node.tagName === 'LI' && (listTag === 'UL' || listTag === 'OL')) {
      blocks.push(`<${listTag.toLowerCase()}>${node.outerHTML}</${listTag.toLowerCase()}>`);
    } else blocks.push(node.outerHTML);
  };
  for (const node of doc.body.childNodes) visit(node);
  return blocks;
}

/** Only modified paragraphs/list items; separate distant changes instead of repeating the page. */
export function descriptionChanges(
  before: string,
  after: string,
): { before: string; after: string }[] {
  const changes: { before: string; after: string }[] = [];
  let pending = { before: '', after: '' };
  const flush = () => {
    if (pending.before || pending.after) changes.push(pending);
    pending = { before: '', after: '' };
  };
  for (const part of sequenceDiff(descriptionBlocks(before), descriptionBlocks(after))) {
    if (part.kind === 'equal') flush();
    else if (part.kind === 'removed') pending.before += part.text;
    else pending.after += part.text;
  }
  flush();
  return changes;
}

export function descriptionText(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  for (const node of doc.body.querySelectorAll('br')) node.replaceWith('\n');
  for (const node of doc.body.querySelectorAll('p,h1,h2,h3,h4,h5,h6,li,pre,blockquote'))
    node.append('\n');
  return (doc.body.textContent ?? '').trim();
}
