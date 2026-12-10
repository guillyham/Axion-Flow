// The description toolbar: undo, redo | text style | bold, italic, underline, strike, text colour,
// highlight, link, link to a task ("#" opens the task picker) | numbered list, bullet list,
// alignment, checklist | paragraph, quote, code | Expandir / Recolher, which grows the editor into
// a panel over almost the whole window and back (RichTextEditor.tsx; owner placed it after the code
// button, 2026-12-10) — and, at the right, what the screen puts there (the task screen's Concluir).
// There are no image or file buttons: files go to the task's Anexos, and the description holds no
// uploads.
//
// Código / Visual, at the right before the shortcuts, switches the editor to its Markdown source
// and back (markdownSource.ts). In Código the formatting buttons are hidden, since the text is
// formatted by typing Markdown; the switch stays in the same place in both views, and Expandir,
// with nothing before it, opens the row.
//
// Buttons keep the editor's selection: a mouse press does not take focus from the text. The text
// style is a searchable select (SelectField.tsx), whose search box does take the focus; picking a
// style gives it back to the text, where the editor kept its selection.
import type { TFunction } from 'i18next';
import { useEditorState, type Editor } from '@tiptap/react';
import type { MouseEvent, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { SelectField, type SelectChoice } from '../components/SelectField.js';
import type { EditorMode } from './editorMode.js';
import { HEADING_LEVELS, type HeadingLevel } from './extensions.js';
import { startTaskLink } from './TaskLinkPicking.js';
import { AlignMenu, HighlightMenu, LinkMenu, TextColorMenu } from './ToolbarMenus.js';
import * as Icons from './toolbarIcons.js';
import { ShortcutHelpButton } from '../shortcuts/ShortcutHelp.js';

type BlockStyle = 'paragraph' | `heading${HeadingLevel}`;

/** What the toolbar shows as on for the text where the cursor is. */
function toolbarState(editor: Editor) {
  const headingLevel = HEADING_LEVELS.find((level) => editor.isActive('heading', { level }));
  const block: BlockStyle = headingLevel === undefined ? 'paragraph' : `heading${headingLevel}`;
  return {
    canUndo: editor.can().undo(),
    canRedo: editor.can().redo(),
    block,
    bold: editor.isActive('bold'),
    italic: editor.isActive('italic'),
    underline: editor.isActive('underline'),
    strike: editor.isActive('strike'),
    orderedList: editor.isActive('orderedList'),
    bulletList: editor.isActive('bulletList'),
    taskList: editor.isActive('taskList'),
    blockquote: editor.isActive('blockquote'),
    codeBlock: editor.isActive('codeBlock'),
  };
}

function setBlockStyle(editor: Editor, style: BlockStyle) {
  const chain = editor.chain().focus();
  if (style === 'paragraph') {
    chain.setParagraph().run();
    return;
  }
  const level = Number(style.replace('heading', '')) as HeadingLevel;
  chain.setHeading({ level }).run();
}

/** Parágrafo, then Título 1 to 3. */
function blockStyleChoices(t: TFunction): SelectChoice[] {
  const headings = HEADING_LEVELS.map((level) => ({
    value: `heading${level}`,
    label: t('richText.heading', { level }),
  }));
  return [{ value: 'paragraph', label: t('richText.paragraph') }, ...headings];
}

/** Keeps the cursor in the text: the button acts on the selection, it does not take focus. */
const keepSelection = (event: MouseEvent) => event.preventDefault();

export function ToolbarButton({
  label,
  isOn,
  disabled,
  onClick,
  children,
}: {
  label: string;
  /** For buttons that switch a style on and off. */
  isOn?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="rich-toolbar__button"
      aria-label={label}
      title={label}
      aria-pressed={isOn}
      disabled={disabled}
      onMouseDown={keepSelection}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/** Código in the visual editor, Visual in Código: names the view it switches to. */
function EditorModeButton({ mode, onClick }: { mode: EditorMode; onClick: () => void }) {
  const { t } = useTranslation();
  const isSource = mode === 'source';
  return (
    <button
      type="button"
      className="rich-toolbar__mode"
      title={isSource ? t('richText.showVisualHint') : t('richText.showSourceHint')}
      onMouseDown={keepSelection}
      onClick={onClick}
    >
      {isSource ? <Icons.VisualView /> : <Icons.MarkdownSource />}
      {isSource ? t('richText.showVisual') : t('richText.showSource')}
    </button>
  );
}

type ToolbarEndProps = {
  mode: EditorMode;
  onToggleMode: () => void;
  /** The screen's own control at the right end (the task screen's Concluir). */
  end?: ReactNode;
};

type ExpandProps = { isExpanded: boolean; onToggleExpanded: () => void };

type ToolbarProps = ToolbarEndProps & ExpandProps & { editor: Editor };

/** Expandir, or Recolher while expanded, in a group of its own. */
function ExpandGroup({ isExpanded, onToggleExpanded }: ExpandProps) {
  const { t } = useTranslation();
  return (
    <div className="rich-toolbar__group">
      <ToolbarButton
        label={isExpanded ? t('richText.shrink') : t('richText.expand')}
        onClick={onToggleExpanded}
      >
        {isExpanded ? <Icons.Shrink /> : <Icons.Expand />}
      </ToolbarButton>
    </div>
  );
}

/** The row's right end: Código / Visual, the shortcuts, and the screen's own control. */
function ToolbarEnd({ mode, onToggleMode, end }: ToolbarEndProps) {
  return (
    <div className="rich-toolbar__end">
      <EditorModeButton mode={mode} onClick={onToggleMode} />
      <ShortcutHelpButton className="rich-toolbar__button" preserveSelection />
      {end}
    </div>
  );
}

export function RichTextToolbar({ editor, ...props }: ToolbarProps) {
  const { t } = useTranslation();
  if (props.mode === 'source') {
    return (
      <div className="rich-toolbar" role="toolbar" aria-label={t('richText.toolbar')}>
        <ExpandGroup {...props} />
        <ToolbarEnd {...props} />
      </div>
    );
  }
  return <FormattingToolbar editor={editor} {...props} />;
}

function FormattingToolbar({ editor, ...props }: ToolbarProps) {
  const { t } = useTranslation();
  const state = useEditorState({
    editor,
    selector: ({ editor: current }) => toolbarState(current),
  });
  const run = () => editor.chain().focus();

  return (
    <div className="rich-toolbar" role="toolbar" aria-label={t('richText.toolbar')}>
      <div className="rich-toolbar__group">
        <ToolbarButton
          label={t('richText.undo')}
          disabled={!state.canUndo}
          onClick={() => run().undo().run()}
        >
          <Icons.Undo />
        </ToolbarButton>
        <ToolbarButton
          label={t('richText.redo')}
          disabled={!state.canRedo}
          onClick={() => run().redo().run()}
        >
          <Icons.Redo />
        </ToolbarButton>
      </div>
      <div className="rich-toolbar__group">
        <SelectField
          className="rich-toolbar__style"
          label={t('richText.style')}
          value={state.block}
          choices={blockStyleChoices(t)}
          onChange={(style) => setBlockStyle(editor, style as BlockStyle)}
        />
      </div>
      <div className="rich-toolbar__group">
        <ToolbarButton
          label={t('richText.bold')}
          isOn={state.bold}
          onClick={() => run().toggleBold().run()}
        >
          <Icons.Bold />
        </ToolbarButton>
        <ToolbarButton
          label={t('richText.italic')}
          isOn={state.italic}
          onClick={() => run().toggleItalic().run()}
        >
          <Icons.Italic />
        </ToolbarButton>
        <ToolbarButton
          label={t('richText.underline')}
          isOn={state.underline}
          onClick={() => run().toggleUnderline().run()}
        >
          <Icons.Underline />
        </ToolbarButton>
        <ToolbarButton
          label={t('richText.strike')}
          isOn={state.strike}
          onClick={() => run().toggleStrike().run()}
        >
          <Icons.Strike />
        </ToolbarButton>
        <TextColorMenu editor={editor} />
        <HighlightMenu editor={editor} />
        <LinkMenu editor={editor} />
        <ToolbarButton label={t('richText.taskLink.insert')} onClick={() => startTaskLink(editor)}>
          <Icons.TaskHash />
        </ToolbarButton>
      </div>
      <div className="rich-toolbar__group">
        <ToolbarButton
          label={t('richText.orderedList')}
          isOn={state.orderedList}
          onClick={() => run().toggleOrderedList().run()}
        >
          <Icons.OrderedList />
        </ToolbarButton>
        <ToolbarButton
          label={t('richText.bulletList')}
          isOn={state.bulletList}
          onClick={() => run().toggleBulletList().run()}
        >
          <Icons.BulletList />
        </ToolbarButton>
        <AlignMenu editor={editor} />
        <ToolbarButton
          label={t('richText.checklist')}
          isOn={state.taskList}
          onClick={() => run().toggleTaskList().run()}
        >
          <Icons.Checklist />
        </ToolbarButton>
      </div>
      <div className="rich-toolbar__group">
        <ToolbarButton
          label={t('richText.plainParagraph')}
          onClick={() => run().clearNodes().setParagraph().run()}
        >
          <Icons.Paragraph />
        </ToolbarButton>
        <ToolbarButton
          label={t('richText.quote')}
          isOn={state.blockquote}
          onClick={() => run().toggleBlockquote().run()}
        >
          <Icons.Quote />
        </ToolbarButton>
        <ToolbarButton
          label={t('richText.code')}
          isOn={state.codeBlock}
          onClick={() => run().toggleCodeBlock().run()}
        >
          <Icons.CodeBlock />
        </ToolbarButton>
      </div>
      <ExpandGroup {...props} />
      <ToolbarEnd {...props} />
    </div>
  );
}
