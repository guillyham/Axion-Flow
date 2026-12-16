// Ajustar tempo (task.dc.html, the dialog over the screen): + or −, hours and minutes, the new
// total as it would be, Aplicar, and the task's history of adjustments (spec §15, §24). Aplicar
// adds a manual entry to the selected person's workday (Pessoa, a searchable select for whoever may
// adjust others' time), limiting deductions to the day's time, a running timer's included; on a day
// without any it says so.
// The server also refuses negative balances. Horas reads hours:minutes the
// way every time box does (time/hoursInput.ts): typing or pasting "0830" or "08:30" there fills
// both boxes, and the second hour digit moves on to Minutos.
import { localDate } from '@rr/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../api.js';
import { Close } from '../components/icons.js';
import { SelectField, type SelectChoice } from '../components/SelectField.js';
import { useModal } from '../components/useModal.js';
import { ownWrites } from '../live/ownWrites.js';
import { keys, meQuery, taskDailyTimeQuery, taskLogQuery } from '../queries.js';
import { can } from '../permissions/can.js';
import { formatHoursClock } from '../time/durationText.js';
import { splitHoursInput } from '../time/hoursInput.js';
import { useNow, useRefreshTime } from '../time/useTimer.js';
import { timeAdjustments } from './adjustments.js';
import { formatAdjustment, formatWorked, parseAdjustment } from './timeText.js';
import { useWhenText } from './useWhenText.js';
import { DailyTimeHistory } from './DailyTimeHistory.js';
import { adjustmentPerson, boundedAdjustment } from './dailyAdjustment.js';
import { withRunningPeople } from './dailyTimeRunning.js';

type Sign = '+' | '-';

const onlyDigits = (text: string) => text.replace(/\D/g, '').slice(0, 2);

/** The refusals a person can act on get their own sentence; anything else, a general one. */
function adjustErrorText(t: TFunction, error: Error): string {
  if (error instanceof ApiError && error.code === 'time_below_zero') {
    return t('adjustTime.belowZero');
  }
  if (error instanceof ApiError && error.code === 'forbidden') return t('adjustTime.forbidden');
  return t('adjustTime.failed');
}

/** Today in the browser's time zone, the day an adjustment counts on. */
function today(): string {
  return localDate(new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone);
}

/** Pessoa's choices: the person adjusting first, then the others with time on the task. */
function personChoices(
  me: { id: string; name: string },
  people: readonly { userId: string; userName: string }[],
): SelectChoice[] {
  const others = people.filter((each) => each.userId !== me.id);
  return [
    { value: me.id, label: me.name },
    ...others.map((each) => ({ value: each.userId, label: each.userName })),
  ];
}

export function AdjustTimeDialog({
  taskNumber,
  workedMinutes,
  onClose,
}: {
  taskNumber: number;
  workedMinutes: number;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const modal = useModal(onClose);
  const hoursInput = useRef<HTMLInputElement>(null);
  const minutesInput = useRef<HTMLInputElement>(null);
  // showModal (in useModal, just above) focuses the first control, the close button; the person
  // came to type a time, so focus goes to Horas after it.
  useEffect(() => hoursInput.current?.focus(), []);
  const titleId = useId();
  const errorId = useId();
  const personFieldId = useId();
  const [sign, setSign] = useState<Sign>('+');
  const [hours, setHours] = useState('');
  const [minutes, setMinutes] = useState('');
  const todayDate = today();
  const [workedOn, setWorkedOn] = useState(todayDate);
  const [chosenPersonId, setChosenPersonId] = useState<string | null>(null);
  const me = useQuery(meQuery).data;
  const daily = useQuery(taskDailyTimeQuery(taskNumber));
  const nowMs = useNow((daily.data?.running.length ?? 0) > 0);
  const people = daily.data ? withRunningPeople(daily.data, nowMs) : [];
  const mayAdjustOthers = me?.profile.isAdministrator === true;
  const person = me
    ? adjustmentPerson(people, me, workedOn, chosenPersonId, mayAdjustOthers)
    : null;
  const requestedChange = (parseAdjustment(sign, hours, minutes) ?? 0) * 60;
  const change = boundedAdjustment(requestedChange, person?.totalSeconds ?? 0);
  const newTotal = Math.max(0, (person?.totalSeconds ?? 0) + change);
  const mayAdjustPerson =
    me && person && (person.userId === me.id ? can(me, 'time.adjust_own') : mayAdjustOthers);
  const canApply =
    workedOn !== '' && workedOn <= todayDate && daily.isSuccess && change !== 0 && mayAdjustPerson;
  const hasNothingToSubtract = daily.isSuccess && requestedChange < 0 && change === 0;
  const refreshTime = useRefreshTime();
  const queryClient = useQueryClient();
  const adjust = useMutation({
    mutationFn: async (requestedSeconds: number) => {
      if (!person) return null;
      const write = async () => {
        let seconds = requestedSeconds;
        if (seconds < 0) {
          const fresh = await api.taskDailyTime(taskNumber);
          const balance =
            fresh.people
              .find((each) => each.userId === person.userId)
              ?.items.find((day) => day.workedOn === workedOn)?.totalSeconds ?? 0;
          seconds = boundedAdjustment(seconds, balance);
        }
        if (seconds === 0) return null;
        return api.addTimeEntry(taskNumber, {
          workedOn,
          durationSeconds: seconds,
          note: null,
          userId: person.userId,
        });
      };
      try {
        return await write();
      } catch (error) {
        // Another adjustment may have changed the balance since the read; recalculate once.
        if (requestedSeconds < 0 && error instanceof ApiError && error.code === 'time_below_zero')
          return write();
        throw error;
      }
    },
    onSuccess: () => {
      setHours('');
      setMinutes('');
    },
    onSettled: async () => {
      // The echo need not read Registro again either: it is read here.
      ownWrites.remember(taskNumber, [{ queryKey: keys.taskLog(taskNumber) }]);
      await Promise.all([
        refreshTime([taskNumber]),
        queryClient.invalidateQueries({ queryKey: keys.taskLog(taskNumber) }),
      ]);
    },
  });
  const typeHours = (text: string) => {
    const parts = splitHoursInput(text);
    setHours(parts.hours);
    if (parts.minutes !== '') setMinutes(parts.minutes);
    const isHoursDone = parts.minutes !== '' || parts.hours.length === 2;
    if (isHoursDone) minutesInput.current?.focus();
  };
  const apply = (event: FormEvent) => {
    event.preventDefault();
    if (canApply && person) {
      // Keep the same person selected when their balance becomes zero after saving.
      setChosenPersonId(person.userId);
      adjust.mutate(requestedChange);
    }
  };

  return (
    <dialog
      ref={modal.ref}
      className="modal adjust-time"
      aria-labelledby={titleId}
      onCancel={modal.onCancel}
    >
      <div className="adjust-time__head">
        <div>
          <h2 className="modal__title" id={titleId}>
            {t('adjustTime.title')}
          </h2>
          <p className="adjust-time__current">
            {t('adjustTime.current', { number: taskNumber, total: formatWorked(workedMinutes) })}
          </p>
        </div>
        <button
          type="button"
          className="adjust-time__close"
          aria-label={t('adjustTime.close')}
          onClick={onClose}
        >
          <Close />
        </button>
      </div>
      {mayAdjustOthers && me && person && (
        <div className="form-field">
          <label htmlFor={personFieldId}>{t('adjustTime.person')}</label>
          <SelectField
            id={personFieldId}
            label={t('adjustTime.person')}
            value={person.userId}
            choices={personChoices(me, people)}
            onChange={setChosenPersonId}
          />
        </div>
      )}
      <form className="adjust-time__entry" onSubmit={apply}>
        <label className="form-field">
          {t('adjustTime.day')}
          <input
            className="input"
            type="date"
            required
            max={todayDate}
            value={workedOn}
            onChange={(event) => setWorkedOn(event.target.value)}
          />
        </label>
        <div className="adjust-time__sign" role="group" aria-label={t('adjustTime.sign')}>
          <SignButton sign="+" chosen={sign} onChoose={setSign} />
          <SignButton sign="-" chosen={sign} onChoose={setSign} />
        </div>
        <label className="adjust-time__field">
          {t('adjustTime.hours')}
          <input
            className="adjust-time__input"
            inputMode="numeric"
            placeholder="HH"
            ref={hoursInput}
            value={hours}
            onChange={(event) => typeHours(event.target.value)}
          />
        </label>
        <span className="adjust-time__colon" aria-hidden="true">
          :
        </span>
        <label className="adjust-time__field">
          {t('adjustTime.minutes')}
          <input
            className="adjust-time__input"
            inputMode="numeric"
            maxLength={2}
            placeholder="MM"
            ref={minutesInput}
            value={minutes}
            onChange={(event) => setMinutes(onlyDigits(event.target.value))}
          />
        </label>
        <button
          type="submit"
          className="button adjust-time__apply"
          disabled={!canApply || adjust.isPending}
          aria-describedby={adjust.error ? errorId : undefined}
        >
          {t('adjustTime.apply')}
        </button>
      </form>
      <p className="adjust-time__preview">
        {person && person.userId !== me?.id
          ? t('adjustTime.personDayTotal', { name: person.userName })
          : t('adjustTime.dayTotal')}{' '}
        <span className="adjust-time__new-total">{formatHoursClock(newTotal)}</span>
      </p>
      {hasNothingToSubtract && (
        <p className="adjust-time__note">{t('adjustTime.nothingToSubtract')}</p>
      )}
      {adjust.error && (
        <p className="adjust-time__note" id={errorId} role="alert">
          {adjustErrorText(t, adjust.error)}
        </p>
      )}
      <DailyTimeHistory taskNumber={taskNumber} />
      <AdjustmentHistory taskNumber={taskNumber} />
    </dialog>
  );
}

function SignButton({
  sign,
  chosen,
  onChoose,
}: {
  sign: Sign;
  chosen: Sign;
  onChoose: (sign: Sign) => void;
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      className="adjust-time__sign-button"
      data-sign={sign === '+' ? 'plus' : 'minus'}
      aria-pressed={sign === chosen}
      aria-label={sign === '+' ? t('adjustTime.plus') : t('adjustTime.minus')}
      onClick={() => onChoose(sign)}
    >
      {sign === '+' ? '+' : '−'}
    </button>
  );
}

/** "Histórico de ajustes desta tarefa": who changed the time, by how much, when. */
function AdjustmentHistory({ taskNumber }: { taskNumber: number }) {
  const { t } = useTranslation();
  const headingId = useId();
  const whenText = useWhenText('log');
  const { data: log = [] } = useQuery(taskLogQuery(taskNumber));
  const adjustments = timeAdjustments(log);

  return (
    <section className="adjust-time__history" aria-labelledby={headingId}>
      <h3 className="adjust-time__history-title" id={headingId}>
        {t('adjustTime.history')}
      </h3>
      {adjustments.length === 0 ? (
        <p className="adjust-time__empty">{t('adjustTime.noHistory')}</p>
      ) : (
        <ol className="adjust-time__list">
          {adjustments.map((adjustment) => (
            <li key={adjustment.id} className="adjust-time__item">
              <span
                className="adjust-time__delta"
                data-sign={adjustment.minutes < 0 ? 'minus' : 'plus'}
              >
                {formatAdjustment(adjustment.minutes)}
              </span>
              <span>
                {adjustment.workedOn && (
                  <time dateTime={adjustment.workedOn}>
                    {adjustment.workedOn.split('-').reverse().join('/')} ·{' '}
                  </time>
                )}
                <strong className="adjust-time__who">{adjustment.actorName}</strong>{' '}
                <time className="adjust-time__when" dateTime={adjustment.at}>
                  {whenText(adjustment.at)}
                </time>
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
