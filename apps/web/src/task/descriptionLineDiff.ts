// Logical description lines retain rich content; bounded LCS aligns both sides of a revision.
import { sequenceDiff } from './conflictDiff.js';

export type DescriptionLine = { number: number; text: string; html: string; links: string[] };
export type DescriptionDiffRow = {
  kind: 'equal' | 'changed';
  before: DescriptionLine | null;
  after: DescriptionLine | null;
};

const LINE_BLOCKS = /^(P|H[1-6]|LI|PRE|BLOCKQUOTE|DIV|TR)$/;

/** Ignore editor-only attributes and equivalent b/strong markup when deciding what changed. */
function lineElement(source: Element, doc: Document): Element {
  const aliases: Record<string, string> = { B: 'strong', I: 'em', S: 'strike' };
  const copy = doc.createElement(aliases[source.tagName] ?? source.tagName.toLowerCase());
  const attributes = [...source.attributes]
    .filter(({ name }) => !/^(class|id|contenteditable|spellcheck)$/.test(name))
    .filter(({ name }) => !name.startsWith('data-') || ['data-type', 'data-checked'].includes(name))
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const { name, value } of attributes) copy.setAttribute(name, value);
  return copy;
}

function descriptionLines(html: string): DescriptionLine[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const lines: DescriptionLine[] = [];
  let fragment = doc.createDocumentFragment();
  let copies = new Map<Element, Element>();
  const append = (leaf: Node, ancestors: Element[]) => {
    let parent: Node = fragment;
    for (const ancestor of ancestors) {
      let copy = copies.get(ancestor);
      if (!copy) {
        copy = lineElement(ancestor, doc);
        parent.appendChild(copy);
        copies.set(ancestor, copy);
      }
      parent = copy;
    }
    parent.appendChild(leaf);
  };
  const flush = () => {
    if (!fragment.hasChildNodes()) return;
    const holder = doc.createElement('div');
    holder.append(fragment);
    lines.push({
      number: lines.length + 1,
      text: holder.textContent ?? '',
      html: holder.innerHTML,
      links: [...holder.querySelectorAll('a[href]')].map((link) => link.getAttribute('href')!),
    });
    fragment = doc.createDocumentFragment();
    copies = new Map();
  };
  const visit = (node: Node, ancestors: Element[]) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? '';
      const parent = ancestors.at(-1);
      if (!text.trim() && (!parent || /^(DIV|UL|OL|TABLE|TBODY|TR)$/.test(parent.tagName))) return;
      const preserveLines = ancestors.length === 0 || ancestors.some((el) => el.tagName === 'PRE');
      const parts = preserveLines ? text.split(/\r?\n/) : [text.replace(/\s+/g, ' ')];
      parts.forEach((part, index) => {
        if (index > 0) flush();
        append(doc.createTextNode(part), ancestors);
      });
      return;
    }
    if (!(node instanceof Element) || /^(SCRIPT|STYLE)$/.test(node.tagName)) return;
    if (node.tagName === 'BR') {
      if (!fragment.hasChildNodes()) append(doc.createTextNode(''), ancestors);
      flush();
      return;
    }
    const block = LINE_BLOCKS.test(node.tagName);
    if (block) flush();
    const count = lines.length;
    if (/^(IMG|HR|INPUT)$/.test(node.tagName)) append(lineElement(node, doc), ancestors);
    else for (const child of node.childNodes) visit(child, [...ancestors, node]);
    if (block) {
      if (lines.length === count && !fragment.hasChildNodes())
        append(doc.createTextNode(''), [...ancestors, node]);
      flush();
    }
  };
  for (const node of doc.body.childNodes) visit(node, []);
  flush();
  return lines;
}

/** Pair changed runs by line, leaving an empty cell opposite additions/deletions. */
export function descriptionLineDiff(before: string, after: string): DescriptionDiffRow[] {
  const left = descriptionLines(before);
  const right = descriptionLines(after);
  const rows: DescriptionDiffRow[] = [];
  let leftIndex = 0;
  let rightIndex = 0;
  let removed: DescriptionLine[] = [];
  let added: DescriptionLine[] = [];
  const flush = () => {
    for (let index = 0; index < Math.max(removed.length, added.length); index++)
      rows.push({ kind: 'changed', before: removed[index] ?? null, after: added[index] ?? null });
    removed = [];
    added = [];
  };
  for (const part of sequenceDiff(
    left.map((line) => line.html),
    right.map((line) => line.html),
  )) {
    if (part.kind === 'equal') {
      flush();
      rows.push({ kind: 'equal', before: left[leftIndex++]!, after: right[rightIndex++]! });
    } else if (part.kind === 'removed') removed.push(left[leftIndex++]!);
    else added.push(right[rightIndex++]!);
  }
  flush();
  return rows;
}
