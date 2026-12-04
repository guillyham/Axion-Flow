// "Testar com a tarefa" under Em resumo: runs the rule as it is now (saved or not) against one task
// and lists what would happen, ✓ or –, with the reason when an action could not act. The server
// runs it in a transaction it always rolls back, so Simular changes nothing (plan 2026-12-03).
import type { PersonalAutomationBody } from '@rr/shared';
import { useMutation } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api.js';
import { simulationLines } from './runText.js';

export function SimulatePanel({
  rule,
  onIncomplete,
}: {
  /** The rule as the server would take it; null while something is still missing. */
  rule: PersonalAutomationBody | null;
  /** Shows what is missing instead of simulating. */
  onIncomplete: () => void;
}) {
  const { t } = useTranslation();
  const inputId = useId();
  const [taskNumber, setTaskNumber] = useState('');
  const simulate = useMutation({
    mutationFn: (variables: { rule: PersonalAutomationBody; taskNumber: number }) =>
      api.simulatePersonalAutomation(variables.rule, variables.taskNumber),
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
    // Not a form of its own: it sits inside the builder's form, and Enter here must simulate,
    // not save.
    <div
      className="personal-automations__simulate"
      role="group"
      aria-label={t('personalAutomations.simulate.run')}
    >
      <label className="personal-automations__param-label" htmlFor={inputId}>
        {t('personalAutomations.simulate.taskNumber')}
      </label>
      <input
        id={inputId}
        className="input personal-automations__task-number"
        inputMode="numeric"
        placeholder={t('personalAutomations.simulate.placeholder')}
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
        {t('personalAutomations.simulate.run')}
      </button>
      {isCurrent && simulate.isError && (
        <p className="error-text personal-automations__simulate-note" role="alert">
          {simulate.error.message}
        </p>
      )}
      {result && (
        <ul
          className="personal-automations__simulation"
          aria-label={t('personalAutomations.simulate.result')}
        >
          {simulationLines(t, result).map((line, index) => (
            <li key={index}>
              <span
                className={`personal-automations__mark personal-automations__mark--${line.mark}`}
                aria-hidden="true"
              >
                {line.mark === 'yes' ? '✓' : '–'}
              </span>
              {line.text}
            </li>
          ))}
        </ul>
      )}
      <p className="personal-automations__simulate-note">
        {t('personalAutomations.simulate.hint')}
      </p>
    </div>
  );
}
