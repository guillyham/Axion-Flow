// "Testar com a tarefa" under Em resumo of a "Criar em outro quadro" rule: asks the server what the
// rule, as it is now (saved or not), would do for one task, and lists it: the conditions, the task
// it would create with its hours, and the follow-ups with theirs or "sem estimativa". The server
// only reads (POST /boards/:id/automations/preview), so Simular creates nothing.
import type { BoardAutomationBody } from '@rr/shared';
import { useMutation } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api.js';
import { simulationLines } from './crossBoardText.js';

export function CrossBoardSimulate({
  boardId,
  automationId,
  rule,
  onIncomplete,
}: {
  boardId: string;
  /** The saved rule, so a board the task chose in its Planejamento counts; null for a new one. */
  automationId: string | null;
  /** The rule as the server would take it; null while something is still missing. */
  rule: BoardAutomationBody | null;
  /** Shows what is missing instead of simulating. */
  onIncomplete: () => void;
}) {
  const { t } = useTranslation();
  const inputId = useId();
  const [taskNumber, setTaskNumber] = useState('');
  const simulate = useMutation({
    mutationFn: (variables: { rule: BoardAutomationBody; taskNumber: number }) =>
      api.previewBoardAutomation(
        boardId,
        variables.rule,
        variables.taskNumber,
        automationId ?? undefined,
      ),
  });
  const number = Number(taskNumber);
  const isNumber = Number.isInteger(number) && number > 0;
  // A result belongs to the rule and task it ran with; after any change it would mislead.
  const isCurrent =
    simulate.variables !== undefined &&
    simulate.variables.taskNumber === number &&
    JSON.stringify(simulate.variables.rule) === JSON.stringify(rule);
  const result = isCurrent ? simulate.data : undefined;

  const run = () => {
    if (!isNumber) return;
    if (rule === null) {
      onIncomplete();
      return;
    }
    simulate.mutate({ rule, taskNumber: number });
  };

  return (
    // Not a form of its own: it sits inside the builder's form, and Enter here must simulate.
    <div
      className="personal-automations__simulate"
      role="group"
      aria-label={t('crossBoardAutomations.simulate.run')}
    >
      <label className="personal-automations__param-label" htmlFor={inputId}>
        {t('crossBoardAutomations.simulate.taskNumber')}
      </label>
      <input
        id={inputId}
        className="input personal-automations__task-number"
        inputMode="numeric"
        placeholder={t('crossBoardAutomations.simulate.placeholder')}
        value={taskNumber}
        onChange={(event) => setTaskNumber(event.target.value.replace(/\D/g, ''))}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          run();
        }}
      />
      <button
        type="button"
        className="button button--outline"
        disabled={!isNumber || simulate.isPending}
        onClick={run}
      >
        {t('crossBoardAutomations.simulate.run')}
      </button>
      {isCurrent && simulate.isError && (
        <p className="error-text personal-automations__simulate-note" role="alert">
          {simulate.error.message}
        </p>
      )}
      {result && (
        <ul
          className="personal-automations__simulation"
          aria-label={t('crossBoardAutomations.simulate.result')}
        >
          {simulationLines(t, result).map((line, index) => (
            <li key={index}>
              <span
                className={`personal-automations__mark personal-automations__mark--${line.mark}`}
                aria-hidden="true"
              >
                {line.mark === 'yes' ? '✓' : '–'}
              </span>
              <span>
                {line.parts.map((part, partIndex) =>
                  part.isWarning ? (
                    <span key={partIndex} className="cross-board__warn">
                      {part.text}
                    </span>
                  ) : (
                    part.text
                  ),
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="personal-automations__simulate-note">
        {t('crossBoardAutomations.simulate.hint')}
      </p>
    </div>
  );
}
