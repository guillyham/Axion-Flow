// A compact date/number range keeps invalid drafts local until both bounds are valid. A field that
// may be blank also asks whether it has a value at all (Qualquer valor, Com valor, Sem valor), in
// the app's searchable select (SelectField.tsx).
import {
  projectDateRange,
  projectNumberRange,
  type ProjectDateRange,
  type ProjectNumberRange,
} from '@rr/shared';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SelectField } from '../components/SelectField.js';

type RangeValue = ProjectDateRange & ProjectNumberRange;
type Draft = { lower: string; upper: string; presence: string };

/** Whether the field must have a value: either way, only with one, or only without. */
const PRESENCES = ['any', 'filled', 'empty'] as const;

function draftOf(value: RangeValue, kind: 'date' | 'number'): Draft {
  let presence = 'any';
  if (value.empty !== undefined) presence = value.empty ? 'empty' : 'filled';
  return {
    lower: String((kind === 'date' ? value.from : value.min) ?? ''),
    upper: String((kind === 'date' ? value.to : value.max) ?? ''),
    presence,
  };
}

function parseDraft(draft: Draft, kind: 'date' | 'number') {
  const value: RangeValue = {};
  if (draft.presence !== 'any') value.empty = draft.presence === 'empty';
  if (!value.empty) {
    if (kind === 'date') {
      if (draft.lower) value.from = draft.lower;
      if (draft.upper) value.to = draft.upper;
    } else {
      if (draft.lower) value.min = Number(draft.lower);
      if (draft.upper) value.max = Number(draft.upper);
    }
  }
  return kind === 'date' ? projectDateRange.safeParse(value) : projectNumberRange.safeParse(value);
}

export function ProjectRangeFilter({
  label,
  kind,
  value = {},
  nullable = false,
  unit,
  onChange,
}: {
  label: string;
  kind: 'date' | 'number';
  value?: RangeValue;
  nullable?: boolean;
  unit?: string | undefined;
  onChange: (value: RangeValue) => void;
}) {
  const { t } = useTranslation();
  const encoded = JSON.stringify(value);
  const [previous, setPrevious] = useState(encoded);
  const submitted = useRef(encoded);
  const [draft, setDraft] = useState(() => draftOf(value, kind));
  const active = Object.values(value).some((part) => part !== undefined);
  const [expanded, setExpanded] = useState(active);
  if (previous !== encoded) {
    setPrevious(encoded);
    if (submitted.current !== encoded) setDraft(draftOf(value, kind));
  }
  const edit = (changes: Partial<Draft>) => {
    const next = { ...draft, ...changes };
    setDraft(next);
    const parsed = parseDraft(next, kind);
    if (parsed.success) {
      submitted.current = JSON.stringify(parsed.data);
      onChange(parsed.data);
    }
  };
  const valid = parseDraft(draft, kind).success;
  const presenceChoices = PRESENCES.map((presence) => ({
    value: presence,
    label: t(`projects.fieldFilters.${presence}`),
  }));
  const boundLabels =
    kind === 'date' ? { lower: 'from', upper: 'to' } : { lower: 'minimum', upper: 'maximum' };
  return (
    <details
      className="project-filter-range"
      open={expanded}
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary>
        {label}
        {unit && <span className="project-filter-range__unit"> ({unit})</span>}
        {active && (
          <span
            className="project-filter-range__active"
            aria-label={t('filters.active', { count: 1 })}
          >
            {' '}
            ●
          </span>
        )}
      </summary>
      <div className="project-filter-range__body">
        {nullable && (
          <SelectField
            label={t('projects.fieldFilters.presenceLabel', { field: label })}
            value={draft.presence}
            choices={presenceChoices}
            onChange={(presence) => edit({ presence })}
          />
        )}
        {draft.presence !== 'empty' && (
          <div className="project-filter-range__bounds">
            {(['lower', 'upper'] as const).map((side) => (
              <label key={side}>
                {t(`projects.fieldFilters.${boundLabels[side]}`)}
                <input
                  className="input"
                  type={kind}
                  min={kind === 'number' ? 0 : undefined}
                  step={kind === 'number' ? 'any' : undefined}
                  aria-label={t(
                    `projects.fieldFilters.${side === 'lower' ? 'lowerLabel' : 'upperLabel'}`,
                    { field: label },
                  )}
                  value={draft[side]}
                  onChange={(event) => edit({ [side]: event.target.value })}
                />
              </label>
            ))}
          </div>
        )}
        {!valid && (
          <p className="error-text" role="alert">
            {t('projects.fieldFilters.invalidRange')}
          </p>
        )}
      </div>
    </details>
  );
}
