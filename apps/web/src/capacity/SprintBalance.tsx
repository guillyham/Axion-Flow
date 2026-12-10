// The sprint's hours as a subtraction, the way the owner counted them in a spreadsheet
// (2026-12-03): capacity − work people have − work nobody has = what is left. One bar shows the
// same parts with one share per task type, in the colour of its Tipo chip (owner, 2026-12-04);
// test work and the work of the people apart do not take the sprint's hours, so they are a bar of
// their own beside it. Under the bar, a small table says each figure once: one row per type, the
// work apart summed below (owner, 2026-12-03: the card used to repeat the same hours three times).
import type { SprintBalance as Balance } from '@rr/shared';
import { useState, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight } from '../components/icons.js';
import { typeColourStyle } from '../components/TaskCardParts.js';
import {
  balanceBarParts,
  balanceLegend,
  type BalanceLegend,
  type BarShare,
  type TypeShare,
  type WorkTotals,
} from './balanceParts.js';
import { CapacityHint } from './CapacityHint.js';
import { capacityDayAndMonth, capacityHours } from './format.js';

/**
 * "Contando de hoje, 10/12, até 31/12": while the sprint runs, its numbers count from today, as
 * days already gone are not free time (owner, 2026-12-10). Nothing before it starts or once over.
 */
export function CountingNote({
  sprint,
}: {
  sprint: { countsFrom: string | null; endsOn: string | null };
}) {
  const { t } = useTranslation();
  if (!sprint.countsFrom) return null;
  return (
    <p className="capacity-counting-note">
      {t('capacity.countsFrom', {
        day: capacityDayAndMonth(sprint.countsFrom),
        endsOn: capacityDayAndMonth(sprint.endsOn ?? sprint.countsFrom),
      })}
    </p>
  );
}

export function SprintBalance({
  balance,
  sprint,
}: {
  balance: Balance;
  /** The days the numbers count, said under them while the sprint runs. */
  sprint?: { countsFrom: string | null; endsOn: string | null };
}) {
  const { t } = useTranslation();
  const nobodyMinutes = balance.unassignedMinutes + balance.plannedMinutes;
  const isShort = balance.freeMinutes < 0;
  return (
    <section className="capacity-balance" aria-label={t('capacity.pool')}>
      <div className="capacity-balance__terms">
        <Term
          minutes={balance.capacityMinutes}
          label={t('capacity.balanceCapacity')}
          hint={{ label: t('capacity.capacity'), text: t('capacity.capacityHint') }}
        />
        <Term
          sign="−"
          minutes={balance.assignedMinutes}
          label={t('capacity.balanceAssigned')}
          hint={{ label: t('capacity.balanceAssigned'), text: t('capacity.balanceAssignedHint') }}
        />
        <Term
          sign="−"
          minutes={nobodyMinutes}
          label={t('capacity.balanceUnassigned')}
          hint={{
            label: t('capacity.balanceUnassigned'),
            text: t('capacity.balanceUnassignedHint'),
          }}
        />
        <Term
          sign="="
          minutes={Math.abs(balance.freeMinutes)}
          label={isShort ? t('capacity.balanceShort') : t('capacity.balanceFree')}
          result={isShort ? 'short' : 'free'}
        />
      </div>
      {sprint && <CountingNote sprint={sprint} />}
      <BalanceBars balance={balance} />
      <TypeTable legend={balanceLegend(balance.byType)} />
    </section>
  );
}

function Term({
  sign,
  minutes,
  label,
  result,
  hint,
}: {
  /** The sign before the number, so a narrow window never wraps it away from it. */
  sign?: '−' | '=';
  minutes: number;
  label: string;
  result?: 'free' | 'short';
  hint?: { label: string; text: string };
}) {
  return (
    <div className="capacity-balance__term" data-result={result}>
      <strong>
        {sign && (
          <span className="capacity-balance__operator" aria-hidden="true">
            {sign}
          </span>
        )}
        {capacityHours(minutes)}
      </strong>
      <span className="capacity-balance__label">
        {result === 'free' && (
          <span className="capacity-balance__swatch" data-part="free" aria-hidden="true" />
        )}
        {label}
        {hint && <CapacityHint label={hint.label} text={hint.text} />}
      </span>
    </div>
  );
}

/**
 * The sprint's bar, and the work apart as a bar of its own after a gap: both on one scale, so
 * 20 h of test work looks as long as 20 h of implementation, but never inside the capacity.
 */
function BalanceBars({ balance }: { balance: Balance }) {
  const { t } = useTranslation();
  const parts = balanceBarParts(balance);
  const hours = {
    capacity: capacityHours(balance.capacityMinutes),
    assigned: capacityHours(balance.assignedMinutes),
    unassigned: capacityHours(balance.unassignedMinutes),
    planned: capacityHours(balance.plannedMinutes),
    free: capacityHours(Math.abs(balance.freeMinutes)),
  };
  return (
    <div className="capacity-balance__bars">
      <div
        className="capacity-balance__bar"
        role="img"
        aria-label={t(parts.isOver ? 'capacity.balanceBarOver' : 'capacity.balanceBar', hours)}
        data-over={parts.isOver || undefined}
        style={{ flexGrow: Math.max(parts.wholeMinutes, 1) }}
      >
        {parts.shares.map((share) => (
          <ShareParts key={shareKey(share)} share={share} />
        ))}
        {/* What is left grows to the bar's right edge, so rounding never leaves an empty gap. */}
        {parts.freePercent > 0 && (
          <span data-part="free" style={{ flexBasis: `${parts.freePercent}%` }} />
        )}
      </div>
      {parts.apart && (
        <div
          className="capacity-balance__bar capacity-balance__bar--apart"
          role="img"
          aria-label={t('capacity.balanceApartBar', { hours: capacityHours(parts.apart.minutes) })}
          style={{ flexGrow: parts.apart.minutes }}
        >
          {parts.apart.shares.map((share) => (
            <ShareParts key={shareKey(share)} share={share} />
          ))}
        </div>
      )}
    </div>
  );
}

/** A type's three parts: with someone (solid), with nobody (striped), planned (outlined). */
function ShareParts({ share }: { share: BarShare }) {
  const width = (percent: number): CSSProperties => ({
    ...typeColourStyle(share.color),
    width: `${percent}%`,
  });
  const name = share.name ?? undefined;
  return (
    <>
      <span data-type={name} data-part="assigned" style={width(share.assignedPercent)} />
      <span data-type={name} data-part="unassigned" style={width(share.unassignedPercent)} />
      <span data-type={name} data-part="planned" style={width(share.plannedPercent)} />
    </>
  );
}

type Column = 'assigned' | 'unassigned' | 'planned';
const COLUMNS: readonly Column[] = ['assigned', 'unassigned', 'planned'];

/**
 * Tipo | com responsável | sem responsável | previstas | total: one row per type, the biggest
 * first, then the work apart summed in a group of its own. The header swatches say what the bar's
 * patterns mean; a column empty in every row is left out.
 */
function TypeTable({ legend }: { legend: BalanceLegend }) {
  const { t } = useTranslation();
  if (legend.rows.length === 0 && !legend.apart) return null;
  const columns = COLUMNS.filter((column) => legend.columns[column]);
  return (
    <table className="capacity-balance__types" aria-label={t('capacity.balanceTypes')}>
      <thead>
        <tr>
          <th scope="col">{t('capacity.balanceTypeColumn')}</th>
          {columns.map((column) => (
            <th key={column} scope="col">
              <span className="capacity-balance__column">
                <span className="capacity-balance__swatch" data-part={column} aria-hidden="true" />
                {t(`capacity.balanceColumn.${column}`)}
              </span>
            </th>
          ))}
          <th scope="col">{t('capacity.balanceColumn.total')}</th>
        </tr>
      </thead>
      <tbody>
        {legend.rows.map((row) =>
          row.isRest ? (
            <GroupRows
              key="rest"
              name={t('capacity.balanceRestTypes')}
              totals={row}
              types={row.types}
              columns={columns}
            />
          ) : (
            <TypeRow key={shareKey(row)} share={row} columns={columns} />
          ),
        )}
      </tbody>
      {legend.apart && (
        <tbody className="capacity-balance__apart-group">
          <GroupRows
            name={t('capacity.balanceApartGroup')}
            note={<ApartNote />}
            totals={legend.apart}
            types={legend.apart.types}
            columns={columns}
          />
        </tbody>
      )}
    </table>
  );
}

function TypeRow({
  share,
  columns,
  isInGroup = false,
}: {
  share: TypeShare;
  columns: readonly Column[];
  isInGroup?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <tr className="capacity-balance__type-row" data-in-group={isInGroup || undefined}>
      <th scope="row">
        <span className="capacity-balance__type-name">
          <TypeDot color={share.color} />
          <span className="capacity-balance__name">
            {share.name ?? t('capacity.balanceNoType')}
          </span>
        </span>
      </th>
      <HoursCells totals={share} columns={columns} />
    </tr>
  );
}

/** A summed row ("Outros tipos", "À parte") and, once opened, its types under it. */
function GroupRows({
  name,
  note,
  totals,
  types,
  columns,
}: {
  name: string;
  note?: ReactNode;
  totals: WorkTotals;
  types: readonly TypeShare[];
  columns: readonly Column[];
}) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <tr className="capacity-balance__group-row">
        <th scope="row">
          <span className="capacity-balance__type-name">
            <TypeDot color={null} />
            <span className="capacity-balance__name">{name}</span>
            {note}
            <button
              type="button"
              className="capacity-balance__by-type"
              aria-expanded={isOpen}
              aria-label={t('capacity.balanceByTypeOf', { group: name })}
              onClick={() => setIsOpen(!isOpen)}
            >
              {t('capacity.balanceTypeCount', { count: types.length })}
              <ChevronRight size={12} />
            </button>
          </span>
        </th>
        <HoursCells totals={totals} columns={columns} />
      </tr>
      {isOpen &&
        types.map((share) => (
          <TypeRow key={shareKey(share)} share={share} columns={columns} isInGroup />
        ))}
    </>
  );
}

/** "fora das horas do sprint ?": the work apart is summed, never taken from what is left. */
function ApartNote() {
  const { t } = useTranslation();
  return (
    <span className="capacity-balance__outside">
      {t('capacity.balanceApartWork')}
      <CapacityHint
        label={t('capacity.balanceApartWorkLabel')}
        text={t('capacity.balanceApartWorkHint')}
      />
    </span>
  );
}

function HoursCells({ totals, columns }: { totals: WorkTotals; columns: readonly Column[] }) {
  return (
    <>
      {columns.map((column) => (
        <td key={column}>
          <Hours minutes={totals[`${column}Minutes`]} />
        </td>
      ))}
      <td className="capacity-balance__total">
        <Hours minutes={totals.totalMinutes} />
      </td>
    </>
  );
}

/** Hours, or a quiet dash for none, so the figures that matter stand out. */
function Hours({ minutes }: { minutes: number }) {
  if (minutes === 0) return <span className="capacity-balance__none">—</span>;
  return <>{capacityHours(minutes)}</>;
}

/** The type's colour, as its chip has it; the neutral chip's for none. */
function TypeDot({ color }: { color: string | null }) {
  return (
    <span className="capacity-balance__swatch" style={typeColourStyle(color)} aria-hidden="true" />
  );
}

/** Types are unique by name; work without a type has none. */
function shareKey(share: TypeShare): string {
  return share.name ?? '';
}
