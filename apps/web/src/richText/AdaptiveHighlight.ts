// Contrast is a view decoration, not a stored text colour: removing a highlight restores the
// person's original formatting, and theme changes never save a new version of the description.
import { Extension } from '@tiptap/react';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { compositeColor, highlightInk, parseCssColor, type Rgba } from './highlightContrast.js';

function backgroundOf(element: HTMLElement): Rgba {
  const ancestors: HTMLElement[] = [];
  for (let current: HTMLElement | null = element; current; current = current.parentElement)
    ancestors.push(current);
  let background: Rgba = [255, 255, 255, 1];
  for (const ancestor of ancestors.reverse()) {
    const color = parseCssColor(getComputedStyle(ancestor).backgroundColor);
    if (color) background = compositeColor(color, background);
  }
  return background;
}

function highlightDecorations(doc: ProseMirrorNode, element: HTMLElement): DecorationSet {
  if (!element.isConnected) return DecorationSet.empty;
  const base = backgroundOf(element);
  const styles = getComputedStyle(element);
  const inks = new Map<string, string>();
  const decorations: Decoration[] = [];
  // Kept outside ProseMirror's managed DOM, so measuring a colour never changes its document.
  const probe = document.createElement('mark');
  probe.style.position = 'fixed';
  probe.style.visibility = 'hidden';
  probe.style.pointerEvents = 'none';
  element.parentElement!.appendChild(probe);
  try {
    doc.descendants((node, position) => {
      if (!node.isText) return;
      const highlight = node.marks.find((mark) => mark.type.name === 'highlight');
      if (!highlight) return;
      const color = typeof highlight.attrs.color === 'string' ? highlight.attrs.color : '';
      let ink = inks.get(color);
      if (!ink) {
        // Palette variables inherit from this editor, including local theme overrides.
        probe.style.backgroundColor = color.replace(
          /var\((--[\w-]+)\)/g,
          (original, name: string) => styles.getPropertyValue(name).trim() || original,
        );
        const background = parseCssColor(getComputedStyle(probe).backgroundColor) ?? [0, 0, 0, 0];
        ink = `var(--color-highlight-ink-${highlightInk(compositeColor(background, base))})`;
        inks.set(color, ink);
      }
      decorations.push(
        Decoration.inline(position, position + node.nodeSize, {
          class: 'adaptive-highlight-text',
          style: `--adaptive-highlight-text: ${ink}`,
        }),
      );
    });
  } finally {
    probe.remove();
  }
  return DecorationSet.create(doc, decorations);
}

export const AdaptiveHighlight = Extension.create({
  name: 'adaptiveHighlight',
  addProseMirrorPlugins() {
    const key = new PluginKey<DecorationSet>('adaptiveHighlight');
    let element: HTMLElement | null = null;
    return [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: () => DecorationSet.empty,
          apply: (transaction, previous) =>
            transaction.getMeta(key) ??
            (transaction.docChanged && element
              ? highlightDecorations(transaction.doc, element)
              : previous.map(transaction.mapping, transaction.doc)),
        },
        props: { decorations: (state) => key.getState(state) },
        view(view) {
          element = view.dom;
          let destroyed = false;
          const refresh = () => {
            if (destroyed || !element) return;
            view.dispatch(
              view.state.tr
                .setMeta(key, highlightDecorations(view.state.doc, element))
                .setMeta('addToHistory', false),
            );
          };
          const observer = new MutationObserver(refresh);
          for (
            let ancestor: HTMLElement | null = element;
            ancestor;
            ancestor = ancestor.parentElement
          )
            observer.observe(ancestor, {
              attributes: true,
              attributeFilter: ['class', 'style', 'data-theme', 'contenteditable'],
            });
          // The editor view must finish construction before its first decoration transaction.
          queueMicrotask(refresh);
          return {
            destroy() {
              destroyed = true;
              observer.disconnect();
              element = null;
            },
          };
        },
      }),
    ];
  },
});
