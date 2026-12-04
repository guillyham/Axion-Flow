// A card's type and tags toggle together between named pills and small colour indicators.
// This is local presentation state: toggling never edits the task or another card.
import type { TaskResponse, TaskTypeResponse } from '@rr/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useShownCardFields } from '../board/useCardFields.js';
import { TagChips } from './CardDetails.js';
import { TypeChip } from './TaskCardParts.js';

export function CardLabels({ task, type }: { task: TaskResponse; type: TaskTypeResponse | null }) {
  const { t } = useTranslation();
  const shown = useShownCardFields();
  const [collapsed, setCollapsed] = useState(false);
  const visibleType = shown.type ? type : null;
  const tags = shown.tags ? task.tags : [];
  if (!visibleType && tags.length === 0) return null;

  const names = [visibleType?.name, ...tags.map((tag) => tag.name)].filter(Boolean).join(', ');
  const label = t(collapsed ? 'card.expandLabels' : 'card.collapseLabels', { names });
  return (
    <button
      type="button"
      className={`card-labels${collapsed ? ' card-labels--collapsed' : ''}`}
      aria-label={label}
      aria-expanded={!collapsed}
      title={label}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        setCollapsed((value) => !value);
      }}
    >
      {visibleType && <TypeChip type={visibleType} />}
      {tags.length > 0 && <TagChips task={task} />}
    </button>
  );
}
