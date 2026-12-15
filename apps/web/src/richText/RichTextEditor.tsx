// The rich-text editor for a task's description (Tiptap), with its toolbar above it. Used
// by the new-task form and by the task screen's Descrição, so both look and behave the same.
// With isEditable off it only shows the text, formatted, with no toolbar (the task screen's read
// mode); links work and checklist boxes can still be ticked, unless `canTickWhileReading` is
// false (someone who may not edit the task). A screen can put its own control at
// the toolbar's right end, before Expandir (the task screen's Concluir).
// Expandir, last in the toolbar, grows the editor into a panel over almost the whole window, as
// Runrun.it's does (owner request, 2026-12-10), with the screen's heading above it and its footer
// below. Only the frame around the editor changes, so it is never made again: the text, cursor,
// undo history and anything waiting to be saved carry on. Recolher, Esc or leaving the editing
// bring it back, and the cursor stays in the text both ways. With the person's "Fechar janelas ao
// clicar fora" on, so does a click on the dimmed margin around it.
// While writing, Código / Visual switches between this editor and its text as Markdown in a plain
// text box (markdownSource.ts); every editor opens in Visual (editorMode.ts). The editor stays the one
// source of the content: each change in Código is read into it, so saving, autosave and the
// HTML sent are the same in both views.
// It writes HTML; the API sanitizes it on save. Shown content goes through the editor's own
// schema, so markup it does not know (a script, say) is never put on the page.
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import { useContext, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ClosesOnOutsideClick } from '../components/closesOnOutsideClick.js';
import { listenForOutsideClicks } from '../components/outsideClick.js';
import { richTextExtensions } from './extensions.js';
import { useSourceView } from './useSourceView.js';
import { RichTextToolbar } from './RichTextToolbar.js';
import { setTaskLinkBoard } from './TaskLinkPicking.js';
import { TaskLinkTitles } from './TaskLinkTitles.js';
import { pasteClipboardImages } from '../task/clipboardImages.js';
import { uploadInlineImage } from './inlineImageUploads.js';
import type { InlineImageSource } from './InlineImageNode.js';
import { fileLimitLabel } from '../task/fileSize.js';

/** The editor's HTML, or '' when it holds no text (the empty document is "<p></p>"). */
export function editorHtml(editor: Editor): string {
  if (editor.isEmpty) return '';
  const html = editor.getHTML();
  if (!html.includes('data-image-upload')) return html;
  const document = new DOMParser().parseFromString(html, 'text/html');
  document.querySelectorAll('img[data-image-upload]').forEach((image) => image.remove());
  return document.body.textContent?.trim() || document.querySelector('img')
    ? document.body.innerHTML
    : '';
}

export function RichTextEditor({
  label,
  placeholder,
  value,
  onChange,
  onBlur,
  className,
  isEditable = true,
  toolbarEnd,
  boardId = null,
  canTickWhileReading = true,
  taskNumber,
  onUploadImage,
  onImagesPendingChange,
  expandedTitle,
  expandedFooter,
}: {
  /** The text box's accessible name ("Descrição"). */
  label: string;
  placeholder: string;
  /** The HTML to show; '' for none. A change from outside shows unless the person is typing. */
  value: string;
  onChange: (html: string) => void;
  onBlur?: () => void;
  className?: string;
  /** False shows the text only, with no toolbar. Turning it on puts the cursor in the text. */
  isEditable?: boolean;
  /** Shown at the right end of the toolbar, just before Expandir. */
  toolbarEnd?: ReactNode;
  /** The board of the task being written: the # picker can list only its tasks. */
  boardId?: string | null;
  /** False: the boxes of a checklist cannot be ticked while reading. Read when the editor is made. */
  canTickWhileReading?: boolean;
  taskNumber?: number | undefined;
  onUploadImage?: ((file: File) => Promise<InlineImageSource>) | undefined;
  onImagesPendingChange?: ((pending: boolean) => void) | undefined;
  /** The expanded panel's heading and accessible name (the task's number and title). */
  expandedTitle?: string | undefined;
  /** Shown at the bottom of the expanded panel (the task screen's "Salvo há …"). */
  expandedFooter?: ReactNode;
}) {
  const { t } = useTranslation();
  const [isExpanded, setIsExpanded] = useState(false);
  const [uploadProblem, setUploadProblem] = useState<string | null>(null);
  const pendingImages = useRef(0);
  const imageProps = useRef({ taskNumber, onUploadImage, onImagesPendingChange });
  imageProps.current = { taskNumber, onUploadImage, onImagesPendingChange };
  // The editor is made once; these keep its callbacks pointing at the latest props.
  const onChangeRef = useRef(onChange);
  const onBlurRef = useRef(onBlur);
  useEffect(() => {
    onChangeRef.current = onChange;
    onBlurRef.current = onBlur;
  });

  const editor: Editor | null = useEditor({
    extensions: richTextExtensions({
      placeholder,
      checklistItemLabel: (itemText) => t('richText.checklistItem', { text: itemText }),
      canTickWhileReading,
      taskNumber: () => imageProps.current.taskNumber ?? null,
    }),
    content: value,
    editable: isEditable,
    editorProps: {
      handlePaste: (_view, event) => {
        const upload = imageProps.current.onUploadImage;
        if (!upload || !event.clipboardData || !editor?.isEditable) return false;
        return pasteClipboardImages(
          event as ClipboardEvent & { clipboardData: DataTransfer },
          (files) => {
            setUploadProblem(null);
            pendingImages.current += files.length;
            imageProps.current.onImagesPendingChange?.(true);
            for (const file of files) {
              void uploadInlineImage(editor, file, upload)
                .catch((error: unknown) => {
                  const message = error instanceof Error ? error.message : String(error);
                  setUploadProblem(
                    message === 'file_too_large'
                      ? t('attachments.tooLarge', { name: file.name, limit: fileLimitLabel(file) })
                      : t('attachments.failed', { name: file.name, message }),
                  );
                })
                .finally(() => {
                  pendingImages.current -= 1;
                  if (!editor.isDestroyed) onChangeRef.current(editorHtml(editor));
                  imageProps.current.onImagesPendingChange?.(pendingImages.current > 0);
                });
            }
          },
        );
      },
      attributes: {
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': label,
        class: 'rich-text__content',
      },
    },
    onUpdate: ({ editor: current }) => onChangeRef.current(editorHtml(current)),
    onBlur: () => {
      if (pendingImages.current === 0) onBlurRef.current?.();
    },
  });

  useEffect(() => {
    if (editor) setTaskLinkBoard(editor, boardId);
  }, [editor, boardId]);

  useEffect(() => {
    // Not a destroyed editor: a loading boundary above can hide the editor and show it again, and
    // its effects then run once more with the editor hiding destroyed, before useEditor makes the
    // next one (2026-12-15: the new-task form's editor crashed and never showed once the app
    // loaded its parts on first use; task-actions.spec "Criar a partir desta").
    if (!editor || editor.isDestroyed || editor.isFocused || pendingImages.current > 0) return;
    if (editorHtml(editor) !== value) editor.commands.setContent(value, { emitUpdate: false });
  }, [editor, value]);

  const sourceView = useSourceView({
    editor,
    isEditable,
    value,
    pendingImages,
    onChange: (html) => onChangeRef.current(html),
  });
  const { isShowingSource, sourceBox } = sourceView;

  const wasEditable = useRef(isEditable);
  useEffect(() => {
    if (!editor || wasEditable.current === isEditable) return;
    wasEditable.current = isEditable;
    editor.setEditable(isEditable, false);
    // The cursor goes to the start, just under Editar, and nothing scrolls to it: focusing the end
    // took a long text to its bottom.
    if (!isEditable) setIsExpanded(false);
    else if (isShowingSource) sourceBox.current?.focus({ preventScroll: true });
    else editor.commands.focus('start', { scrollIntoView: false });
  }, [editor, isEditable]);

  // Expandir and Recolher, by mouse or keyboard, leave the cursor where it was in the text.
  const setExpanded = (expanded: boolean) => {
    setIsExpanded(expanded);
    if (isShowingSource) sourceBox.current?.focus({ preventScroll: true });
    else editor?.commands.focus(null, { scrollIntoView: false });
  };

  const layer = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const closesOnOutsideClick = useContext(ClosesOnOutsideClick);
  const collapse = useRef(() => setExpanded(false));
  collapse.current = () => setExpanded(false);
  useEffect(() => {
    if (!isExpanded || !closesOnOutsideClick) return;
    return listenForOutsideClicks(layer.current!, frame.current!, () => collapse.current());
  }, [isExpanded, closesOnOutsideClick]);

  // Esc collapses the panel first, before it ends the editing or closes a dialog around it.
  const onKeyDown = (event: KeyboardEvent) => {
    if (!isExpanded || event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    setExpanded(false);
  };

  return (
    <div
      ref={layer}
      className={`rich-text ${className ?? ''}`}
      data-expanded={isExpanded || undefined}
      role={isExpanded ? 'dialog' : undefined}
      aria-modal={isExpanded || undefined}
      aria-label={isExpanded ? (expandedTitle ?? label) : undefined}
      onKeyDown={onKeyDown}
    >
      {/* The panel's frame; while collapsed it adds no box of its own (rich-text.css). */}
      <div className="rich-text__frame" ref={frame}>
        {isExpanded && expandedTitle && (
          <h2 className="rich-text__expanded-heading">{expandedTitle}</h2>
        )}
        {uploadProblem && (
          <p className="error-text" role="alert">
            {uploadProblem}
          </p>
        )}
        {editor && isEditable && (
          <RichTextToolbar
            editor={editor}
            isExpanded={isExpanded}
            onToggleExpanded={() => setExpanded(!isExpanded)}
            mode={isShowingSource ? 'source' : 'visual'}
            onToggleMode={sourceView.toggleMode}
            end={toolbarEnd}
          />
        )}
        {isShowingSource && (
          <textarea
            ref={sourceBox}
            className="rich-text__source"
            aria-label={t('richText.sourceLabel', { label })}
            spellCheck={false}
            value={sourceView.source}
            onChange={sourceView.typeSource}
            onBlur={() => onBlurRef.current?.()}
          />
        )}
        {editor && (
          <TaskLinkTitles editor={editor}>
            {/* Kept mounted in Código: it holds the content and its undo history. */}
            <EditorContent editor={editor} className="rich-text__body" hidden={isShowingSource} />
          </TaskLinkTitles>
        )}
        {isExpanded && expandedFooter && (
          <div className="rich-text__expanded-footer">{expandedFooter}</div>
        )}
      </div>
    </div>
  );
}
