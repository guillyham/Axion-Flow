// Código, the description editor's Markdown view (RichTextEditor). The Tiptap editor stays the one
// holder of the content: opening Código writes its content as Markdown (markdownSource.ts), and
// each change typed there is read back into it and reported as the editor's HTML, so saving and
// autosave work the same in both views. Every editor opens in Visual; Código is opt-in (editorMode.ts).
import type { Editor } from '@tiptap/react';
import { useEffect, useRef, useState, type ChangeEvent, type RefObject } from 'react';
import { editorHtml } from './RichTextEditor.js';
import { useEditorMode } from './editorMode.js';
import { contentOfMarkdown, markdownOf } from './markdownSource.js';

export function useSourceView({
  editor,
  isEditable,
  value,
  pendingImages,
  onChange,
}: {
  editor: Editor | null;
  /** Código is for writing only: while reading, the text is always shown formatted. */
  isEditable: boolean;
  /** The HTML the screen shows, to notice a change made elsewhere while Código is open. */
  value: string;
  /** Images still uploading: their place in the text is not settled, so the view stays. */
  pendingImages: RefObject<number>;
  onChange: (html: string) => void;
}) {
  const [mode, setMode] = useEditorMode();
  const isShowingSource = isEditable && mode === 'source';
  const [source, setSource] = useState('');
  const sourceBox = useRef<HTMLTextAreaElement>(null);

  // Opening Código (the switch) shows the editor's
  // content as Markdown at that moment; a change saved elsewhere while it is open shows too,
  // unless the person is typing in it.
  const wasShowingSource = useRef(false);
  useEffect(() => {
    const isOpening = isShowingSource && !wasShowingSource.current;
    wasShowingSource.current = isShowingSource;
    if (!editor || !isShowingSource) return;
    const isTyping = document.activeElement === sourceBox.current;
    if (isOpening || !isTyping) setSource(markdownOf(editor));
  }, [editor, isShowingSource, value]);

  const typeSource = (event: ChangeEvent<HTMLTextAreaElement>) => {
    const markdown = event.target.value;
    setSource(markdown);
    if (!editor) return;
    editor.commands.setContent(contentOfMarkdown(editor, markdown), { emitUpdate: false });
    onChange(editorHtml(editor));
  };

  // The switch puts the cursor in the view it opens, at the start, without scrolling.
  const focusAfterSwitch = useRef(false);
  const toggleMode = () => {
    if (!editor || pendingImages.current > 0) return;
    focusAfterSwitch.current = true;
    setMode(mode === 'source' ? 'visual' : 'source');
  };
  useEffect(() => {
    if (!editor || !focusAfterSwitch.current) return;
    focusAfterSwitch.current = false;
    if (isShowingSource) sourceBox.current?.focus({ preventScroll: true });
    else editor.commands.focus('start', { scrollIntoView: false });
  }, [editor, isShowingSource]);

  return { isShowingSource, source, sourceBox, typeSource, toggleMode };
}
