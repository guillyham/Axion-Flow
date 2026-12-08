// How task links get into a description, faster than pasting them one by one: typing "#" and the
// start of a task number or title opens the task picker (TaskLinkPicker.tsx) at the cursor; Enter
// or a click puts the link in, and "#" on the next line opens it again. A "#" on its own opens
// nothing: "# ", "## " and "### " start headings, and the picker popping up on their "#" covered
// the line and read as if headings did not work (owner report, 2026-12-08). The toolbar's
// "Link para tarefa" is the exception: it opens the picker on its "#" straight away.
// Pasting a list of task numbers ("#N", one per line) or Runrun.it task addresses puts in a link
// for each.
// The editor's screen says which board the task is on (`setTaskLinkBoard`), so the picker can
// open on that board's tasks.
import { Extension, ReactRenderer, type Editor } from '@tiptap/react';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Suggestion, type SuggestionProps } from '@tiptap/suggestion';
import { pastedTaskNumbers } from './taskLinks.js';
import { insertTaskLinks } from './TaskLinkNode.js';
import {
  TaskLinkPicker,
  type TaskLinkPickerHandle,
  type TaskLinkPickerProps,
} from './TaskLinkPicker.js';

/** The character that opens the picker. */
export const TASK_LINK_CHARACTER = '#';

const pickerKey = new PluginKey('taskLinkPicker');
const pasteKey = new PluginKey('taskLinkPaste');

type PickedTask = { number: number };

/**
 * The board of the task each editor is writing, for the picker's Este quadro. Kept beside the
 * editor rather than in its storage: Tiptap types storage through a module it does not export
 * to us. Weak, so an editor that is gone takes its entry with it.
 */
const boardOfEditor = new WeakMap<Editor, string | null>();

/** Where the toolbar's "Link para tarefa" put its "#", in each editor, while its picker is open. */
const toolbarHashOfEditor = new WeakMap<Editor, number>();

/**
 * Whether the picker shows for this "#…": once a number or a word follows the "#", or at once for
 * the toolbar's "#". Never for "# " or "##", which start headings.
 */
function shouldShowPicker(editor: Editor, range: { from: number }, query: string): boolean {
  if (toolbarHashOfEditor.get(editor) === range.from) return true;
  return /^[^\s#]/.test(query);
}

/**
 * Where the picker's list goes: inside the dialog the editor is in, if any, since a modal dialog
 * covers everything outside it.
 */
function pickerHost(editor: Editor): HTMLElement {
  return editor.view.dom.closest('dialog') ?? document.body;
}

/** The picker's life while "#…" is being typed: shown, kept up to date, then removed. */
function pickerLifecycle() {
  let renderer: ReactRenderer<TaskLinkPickerHandle, TaskLinkPickerProps> | null = null;
  let unmount: (() => void) | null = null;

  const pickerProps = (props: SuggestionProps<PickedTask, PickedTask>): TaskLinkPickerProps => ({
    query: props.query,
    boardId: boardOfEditor.get(props.editor) ?? null,
    onPick: (number) => props.command({ number }),
  });

  return {
    onStart(props: SuggestionProps<PickedTask, PickedTask>) {
      renderer = new ReactRenderer(TaskLinkPicker, {
        editor: props.editor,
        props: pickerProps(props),
        className: 'task-link-picker__host',
      });
      pickerHost(props.editor).append(renderer.element);
      unmount = props.mount(renderer.element);
    },
    onUpdate(props: SuggestionProps<PickedTask, PickedTask>) {
      renderer?.updateProps(pickerProps(props));
    },
    onKeyDown({ event }: { event: KeyboardEvent }) {
      // Esc closes the picker (Suggestion does that) and nothing else: without this it went on
      // to the description around the editor, where Esc means Concluir, and left edit mode.
      if (event.key === 'Escape') event.stopPropagation();
      return renderer?.ref?.onKeyDown(event) ?? false;
    },
    onExit(props: SuggestionProps<PickedTask, PickedTask>) {
      toolbarHashOfEditor.delete(props.editor);
      unmount?.();
      renderer?.element.remove();
      renderer?.destroy();
      renderer = null;
      unmount = null;
    },
  };
}

export const TaskLinkPicking = Extension.create({
  name: 'taskLinkPicking',
  // Before the link's own paste handling, so a pasted Runrun.it task address becomes a task link.
  priority: 101,

  addProseMirrorPlugins() {
    const editor = this.editor;
    const picker = Suggestion<PickedTask, PickedTask>({
      editor,
      pluginKey: pickerKey,
      char: TASK_LINK_CHARACTER,
      // Titles have spaces: "#transferência contratos" searches both words.
      allowSpaces: true,
      shouldShow: ({ editor: current, range, query }) => shouldShowPicker(current, range, query),
      command: ({ editor: current, range, props }) => {
        insertTaskLinks(current, [props.number], range);
      },
      render: pickerLifecycle,
    });
    const paste = new Plugin({
      key: pasteKey,
      props: {
        handlePaste: (_view, event) => {
          const numbers = pastedTaskNumbers(event.clipboardData?.getData('text/plain') ?? '');
          if (numbers === null) return false;
          return insertTaskLinks(editor, numbers);
        },
      },
    });
    return [picker, paste];
  },
});

/** Tells the picker which board the task being written is on (null: none yet). */
export function setTaskLinkBoard(editor: Editor, boardId: string | null): void {
  boardOfEditor.set(editor, boardId);
}

/** The toolbar's "Link para tarefa": types "#" at the cursor and opens the picker on it. */
export function startTaskLink(editor: Editor): void {
  const { $from } = editor.state.selection;
  const before = $from.parent.textBetween(0, $from.parentOffset);
  // The picker opens only on a "#" that starts a word.
  const needsSpace = before !== '' && !/\s$/.test(before);
  toolbarHashOfEditor.set(editor, $from.pos + (needsSpace ? 1 : 0));
  editor
    .chain()
    .focus()
    .insertContent(needsSpace ? ` ${TASK_LINK_CHARACTER}` : TASK_LINK_CHARACTER)
    .run();
}
