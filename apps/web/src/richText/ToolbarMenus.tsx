// Small toolbar menus: the shared colour picker, alignment and links.
import { useEditorState, type Editor } from '@tiptap/react';
import { useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { usePopover } from '../task/usePopover.js';
import { ColorPicker } from '../components/ColorPicker.js';
import * as Icons from './toolbarIcons.js';

const ALIGNMENTS = ['left', 'center', 'right', 'justify'] as const;
type Alignment = (typeof ALIGNMENTS)[number];

const ALIGNMENT_ICONS: Record<Alignment, () => ReactNode> = {
  left: Icons.AlignLeft,
  center: Icons.AlignCenter,
  right: Icons.AlignRight,
  justify: Icons.AlignJustify,
};

const keepSelection = (event: MouseEvent) => event.preventDefault();

/** A toolbar button with its menu under it; Esc or a click outside closes the menu. */
function ToolbarMenu({
  label,
  icon,
  children,
}: {
  label: string;
  icon: ReactNode;
  /** The menu's content; `close` puts the focus back in the text. */
  children: (close: () => void) => ReactNode;
}) {
  const popover = usePopover();
  const close = () => popover.setOpen(false);
  return (
    <div className="rich-menu" ref={popover.root} onKeyDown={popover.onKeyDown}>
      <button
        type="button"
        ref={popover.button}
        className="rich-toolbar__button"
        aria-label={label}
        title={label}
        aria-haspopup="true"
        aria-expanded={popover.open}
        onMouseDown={keepSelection}
        onClick={() => popover.setOpen(!popover.open)}
      >
        {icon}
      </button>
      {popover.open && (
        <div className="rich-menu__popover" role="group" aria-label={label}>
          {children(close)}
        </div>
      )}
    </div>
  );
}

export function TextColorMenu({ editor }: { editor: Editor }) {
  const { t } = useTranslation();
  const current = useEditorState({
    editor,
    selector: ({ editor: e }) => (e.getAttributes('textStyle').color as string | undefined) ?? null,
  });
  return (
    <ColorPicker
      label={t('richText.textColor')}
      clearLabel={t('richText.noColor')}
      value={current}
      className="rich-toolbar__button"
      onChange={(color) => {
        const chain = editor.chain().focus();
        if (color) chain.setColor(color).run();
        else chain.unsetColor().run();
      }}
    >
      <Icons.TextColor />
    </ColorPicker>
  );
}

export function HighlightMenu({ editor }: { editor: Editor }) {
  const { t } = useTranslation();
  const current = useEditorState({
    editor,
    selector: ({ editor: e }) => (e.getAttributes('highlight').color as string | undefined) ?? null,
  });
  return (
    <ColorPicker
      label={t('richText.highlight')}
      clearLabel={t('richText.noHighlight')}
      value={current}
      className="rich-toolbar__button"
      onChange={(color) => {
        const chain = editor.chain().focus();
        if (color) chain.setHighlight({ color }).run();
        else chain.unsetHighlight().run();
      }}
    >
      <Icons.Highlighter />
    </ColorPicker>
  );
}

export function AlignMenu({ editor }: { editor: Editor }) {
  const { t } = useTranslation();
  const current = useEditorState({
    editor,
    selector: ({ editor: e }) =>
      ALIGNMENTS.find((alignment) => e.isActive({ textAlign: alignment })) ?? 'left',
  });
  const CurrentIcon = ALIGNMENT_ICONS[current];
  return (
    <ToolbarMenu label={t('richText.align')} icon={<CurrentIcon />}>
      {(close) => (
        <div className="rich-menu__row">
          {ALIGNMENTS.map((alignment) => {
            const AlignmentIcon = ALIGNMENT_ICONS[alignment];
            return (
              <button
                key={alignment}
                type="button"
                className="rich-toolbar__button"
                aria-label={t(`richText.alignments.${alignment}`)}
                title={t(`richText.alignments.${alignment}`)}
                aria-pressed={current === alignment}
                onMouseDown={keepSelection}
                onClick={() => {
                  editor.chain().focus().setTextAlign(alignment).run();
                  close();
                }}
              >
                <AlignmentIcon />
              </button>
            );
          })}
        </div>
      )}
    </ToolbarMenu>
  );
}

/**
 * The address for the selected text. Not a <form>: the editor sits inside the new-task form, and
 * Enter here must set the link, not save the task.
 */
function LinkFields({ editor, close }: { editor: Editor; close: () => void }) {
  const { t } = useTranslation();
  const [href, setHref] = useState(() => (editor.getAttributes('link').href as string) ?? '');
  const isLinked = editor.isActive('link');

  const apply = () => {
    const address = href.trim();
    const chain = editor.chain().focus().extendMarkRange('link');
    if (address === '') chain.unsetLink().run();
    else chain.setLink({ href: address }).run();
    close();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    event.stopPropagation();
    apply();
  };

  return (
    <div className="rich-menu__link">
      <input
        className="input rich-menu__address"
        type="url"
        aria-label={t('richText.linkAddress')}
        placeholder="https://"
        autoFocus
        value={href}
        onChange={(event) => setHref(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <button type="button" className="button" onClick={apply}>
        {t('richText.linkApply')}
      </button>
      {isLinked && (
        <button
          type="button"
          className="link-button"
          onClick={() => {
            editor.chain().focus().extendMarkRange('link').unsetLink().run();
            close();
          }}
        >
          {t('richText.linkRemove')}
        </button>
      )}
    </div>
  );
}

export function LinkMenu({ editor }: { editor: Editor }) {
  const { t } = useTranslation();
  return (
    <ToolbarMenu label={t('richText.link')} icon={<Icons.LinkChain />}>
      {(close) => <LinkFields editor={editor} close={close} />}
    </ToolbarMenu>
  );
}
