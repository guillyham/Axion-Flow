// A card's type and tags toggle together between named pills and small colour indicators. A plain
// click (or Enter or Space) does it for every card of the card's column; Ctrl/⌘+click (or
// Ctrl/⌘+Enter) for this card alone (board/columnLabels.ts). Presentation only: it never edits a
// task, and the click stays here, so it does not open the task as a click on the card does.
import type { TaskCardResponse, TaskTypeResponse } from '@rr/shared';
import type { KeyboardEvent, MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { labelToggleScope } from '../board/columnLabels.js';
import { useShownCardFields } from '../board/useCardFields.js';
import { useColumnLabels } from '../board/useColumnLabels.js';
import { matchesAppShortcut } from '../shortcuts/shortcuts.js';
import { TagChips } from './CardDetails.js';
import { TypeChip } from './TaskCardParts.js';

export function CardLabels({
  task,
  type,
}: {
  task: TaskCardResponse;
  type: TaskTypeResponse | null;
}) {
  const { t } = useTranslation();
  const shown = useShownCardFields();
  const labels = useColumnLabels();
  const visibleType = shown.type ? type : null;
  const tags = shown.tags ? task.tags : [];
  if (!visibleType && tags.length === 0) return null;

  const collapsed = labels.isCollapsed(task.stageId, task.id);
  const names = [visibleType?.name, ...tags.map((tag) => tag.name)].filter(Boolean).join(', ');
  const label = t(collapsed ? 'card.expandLabels' : 'card.collapseLabels', { names });

  const onClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (labelToggleScope(event) === 'card') labels.toggleCard(task.stageId, task.id);
    else labels.toggleColumn(task.stageId, task.id);
  };
  // Enter and Space reach onClick as a plain click; Ctrl/⌘+Enter is the keyboard's one-card toggle.
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!matchesAppShortcut(event, 'cardLabels')) return;
    // No click follows: the browser would otherwise press the button for Enter as well.
    event.preventDefault();
    event.stopPropagation();
    labels.toggleCard(task.stageId, task.id);
  };
  return (
    <button
      type="button"
      className={`card-labels${collapsed ? ' card-labels--collapsed' : ''}`}
      aria-label={label}
      aria-expanded={!collapsed}
      aria-keyshortcuts="Control+Enter Meta+Enter"
      title={label}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={onClick}
      onKeyDown={onKeyDown}
    >
      {visibleType && <TypeChip type={visibleType} />}
      {tags.length > 0 && <TagChips task={task} />}
    </button>
  );
}
