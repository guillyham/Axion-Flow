// The rich-text editor for places drawn on screens that do not need it yet: the new-task form,
// which every signed-in screen can open. The editor and Tiptap under it are about a quarter of
// the app, so they come in a file of their own the first time the form opens
// (components/lazyPart.ts); until then the editor's box stands empty, with a placeholder line in
// it. The task screen loads the editor with itself (task/LazyTaskScreen.tsx) and uses it directly.
import { Suspense, type ComponentProps } from 'react';
import { lazyPart } from '../components/lazyPart.js';
import { LoadingStatus, PlaceholderBar } from '../components/LoadingPlaceholder.js';
import type { RichTextEditor } from './RichTextEditor.js';

const RichTextEditorPart = lazyPart(() => import('./RichTextEditor.js'), 'RichTextEditor');

type Props = ComponentProps<typeof RichTextEditor>;

/**
 * The editor's box, as big as the editor's, while its code comes: its toolbar's room included, or
 * the form would grow, and jump in the window, when the editor arrives
 * (new-task-editor-loading.regression.spec.ts).
 */
function EditorPlaceholder({ className }: { className?: string }) {
  return (
    <div className={`rich-text ${className ?? ''}`} aria-busy="true">
      <LoadingStatus />
      <div className="rich-toolbar-space" />
      <div className="rich-text__content">
        <PlaceholderBar width="wide" />
      </div>
    </div>
  );
}

export function LazyRichTextEditor(props: Props) {
  return (
    <Suspense fallback={<EditorPlaceholder className={props.className} />}>
      <RichTextEditorPart {...props} />
    </Suspense>
  );
}
