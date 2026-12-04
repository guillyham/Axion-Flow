// Which view the description editor shows while writing: Visual (the formatted editor) or Código
// (the same text as Markdown). Visual is always where an editor starts; Código is opt-in each
// time and lasts only while that editor is open (owner rule, 2026-12-03).
import { useState } from 'react';

export const EDITOR_MODES = ['visual', 'source'] as const;
export type EditorMode = (typeof EDITOR_MODES)[number];

/** This editor's view, starting at Visual, and the way to change it. */
export function useEditorMode(): [EditorMode, (mode: EditorMode) => void] {
  return useState<EditorMode>('visual');
}
