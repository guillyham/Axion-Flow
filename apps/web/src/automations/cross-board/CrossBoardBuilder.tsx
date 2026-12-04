// The right column of Automações › Criar em outro quadro, in the guided-builder look of Eu ›
// Automações (d-quadro-outros.html): the rule's name and Ligada switch, then 1 Quando (a column of
// this board), 2 Se (optionally one type), 3 Então (the "Criar tarefa em outro quadro" card), the
// note that the new task follows the target board's rules, Em resumo with Simular, and the footer.
// Where the rule goes today and which tasks it brings are asked of the server as the draft changes
// (a read-only preview), so the card shows "Hoje: Sprint 161" before anything is saved. People who
// may not change the board's rules see it all, read-only.
import type {
  BoardAutomationBody,
  BoardAutomationResponse,
  BoardStageResponse,
  TaskTypeResponse,
} from '@rr/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { api } from '../../api.js';
import { Toggle } from '../../components/Toggle.js';
import { keys } from '../../queries.js';
import { BuilderStep } from '../BuilderStep.js';
import { CreateOnBoardAction } from './CreateOnBoardAction.js';
import {
  bodyOf,
  draftProblems,
  previewBodyOf,
  type CrossBoardDraft,
  type CrossBoardProblem,
} from './crossBoardDraft.js';
import { summaryParts, type CrossBoardNames } from './crossBoardText.js';
import { CrossBoardSimulate } from './CrossBoardSimulate.js';
import { TriggerColumn, TypeCondition } from './CrossBoardSteps.js';

type Option = { id: string; name: string };

/** The longest name the server takes (BOARD_AUTOMATION_NAME_MAX). */
const NAME_MAX_LENGTH = 120;

export function CrossBoardBuilder({
  board,
  savedRule,
  draft,
  names,
  types,
  stems,
  otherBoards,
  canManage,
  isNew,
  isDirty,
  isPending,
  error,
  onChange,
  onSave,
  onDiscard,
  onDelete,
}: {
  board: { id: string; name: string; stages: readonly BoardStageResponse[] };
  /** The rule as saved, when it is not new: who it acts as. */
  savedRule: BoardAutomationResponse | null;
  draft: CrossBoardDraft;
  names: CrossBoardNames;
  types: readonly TaskTypeResponse[];
  stems: readonly string[];
  otherBoards: readonly Option[];
  canManage: boolean;
  isNew: boolean;
  isDirty: boolean;
  isPending: boolean;
  /** Why the last save failed, or why a list could not be read. */
  error: Error | null;
  onChange: (draft: CrossBoardDraft) => void;
  onSave: (body: BoardAutomationBody) => void;
  onDiscard: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  // The steps read as the personal builder's: "Quando · o que faz a regra começar".
  const step = (key: string) => t(`personalAutomations.steps.${key}`);
  const [showsProblems, setShowsProblems] = useState(false);
  const problems = draftProblems(draft);
  const rule = bodyOf(draft);
  const destination = useDestination(board.id, draft, board.stages[0]?.id);
  const summary = summaryParts(t, draft, names, destination.target);

  return (
    <form
      className="personal-automations__builder cross-board__builder"
      aria-label={t('crossBoardAutomations.editor')}
      onSubmit={(event) => {
        event.preventDefault();
        setShowsProblems(true);
        if (rule) onSave(rule);
      }}
    >
      <fieldset className="personal-automations__fieldset" disabled={isPending || !canManage}>
        <div className="personal-automations__builder-top">
          <input
            className="personal-automations__name"
            aria-label={t('crossBoardAutomations.name')}
            placeholder={t('crossBoardAutomations.namePlaceholder')}
            maxLength={NAME_MAX_LENGTH}
            value={draft.name}
            onChange={(event) => onChange({ ...draft, name: event.target.value })}
          />
          <Toggle
            checked={draft.isEnabled}
            onChange={(isEnabled) => onChange({ ...draft, isEnabled })}
          >
            {t('crossBoardAutomations.enabled')}
          </Toggle>
        </div>
        {!canManage && <p className="cross-board__hint">{t('crossBoardAutomations.readOnly')}</p>}
        <ol className="personal-automations__steps">
          <BuilderStep number={1} tone="when" title={step('when')} hint={step('whenHint')}>
            <TriggerColumn draft={draft} stages={board.stages} onChange={onChange} />
          </BuilderStep>
          <BuilderStep number={2} title={step('if')} hint={step('ifHint')}>
            <TypeCondition draft={draft} types={types} names={names} onChange={onChange} />
          </BuilderStep>
          <BuilderStep number={3} tone="then" title={step('then')} hint={step('thenHint')}>
            <CreateOnBoardAction
              draft={draft}
              stems={stems}
              boards={otherBoards}
              types={types}
              targetToday={destination.today}
              rows={destination.rows}
              onChange={onChange}
            />
          </BuilderStep>
        </ol>
        <p className="cross-board__note">
          <span aria-hidden="true">ⓘ</span>
          <span>
            <Trans
              i18nKey={
                destination.target
                  ? 'crossBoardAutomations.linkedNote'
                  : 'crossBoardAutomations.linkedNoteNoTarget'
              }
              values={{ target: destination.target?.name ?? '', board: board.name }}
              components={{ b: <strong /> }}
            />
          </span>
        </p>
        <section
          className="personal-automations__summary"
          aria-label={t('crossBoardAutomations.summary.title')}
        >
          <h4>{t('crossBoardAutomations.summary.title')}</h4>
          <p>
            <strong>{t('crossBoardAutomations.summary.when')}</strong> {summary.when},{' '}
            <strong>{t('crossBoardAutomations.summary.then')}</strong> {summary.then}.
          </p>
          {savedRule && (
            <p className="cross-board__hint cross-board__acts-as">
              {t('crossBoardAutomations.summary.actsAs', { name: savedRule.savedBy.name })}
            </p>
          )}
          <CrossBoardSimulate
            boardId={board.id}
            automationId={savedRule?.id ?? null}
            rule={rule}
            onIncomplete={() => setShowsProblems(true)}
          />
        </section>
        {showsProblems && problems.length > 0 && <ProblemList problems={problems} />}
        {showsProblems && problems.length === 0 && rule === null && (
          <p className="error-text" role="alert">
            {t('crossBoardAutomations.problems.invalid')}
          </p>
        )}
        {error && (
          <p className="error-text" role="alert">
            {error.message}
          </p>
        )}
        {canManage && (
          <footer className="personal-automations__footer">
            {!isNew && (
              <button
                type="button"
                className="button button--ghost personal-automations__delete"
                onClick={onDelete}
              >
                {t('personalAutomations.footer.delete')}
              </button>
            )}
            <span className="personal-automations__spacer" />
            {isDirty && (
              <span className="personal-automations__unsaved" role="status">
                {t('personalAutomations.footer.unsaved')}
              </span>
            )}
            <button
              type="button"
              className="button button--outline"
              disabled={!isDirty}
              onClick={() => {
                setShowsProblems(false);
                onDiscard();
              }}
            >
              {t('personalAutomations.footer.discard')}
            </button>
            <button type="submit" className="button" disabled={!isDirty}>
              {t('personalAutomations.footer.save')}
            </button>
          </footer>
        )}
      </fieldset>
    </form>
  );
}

/**
 * Where the draft would create today and the tasks it brings, from the server. Under the board's
 * key, so a renamed or new sprint board reloads it live.
 */
function useDestination(boardId: string, draft: CrossBoardDraft, anyStageId: string | undefined) {
  const body = previewBodyOf(draft, anyStageId);
  const preview = useQuery({
    queryKey: [...keys.boardAutomations(boardId), 'preview', body],
    queryFn: () => api.previewBoardAutomation(boardId, body!),
    enabled: body !== null,
    placeholderData: keepPreviousData,
  });
  // Without a target chosen there is nothing to show, whatever was asked before; while the first
  // answer is on its way, where it goes is not known yet (not "nowhere").
  if (body === null || !preview.data) {
    return { target: null, today: 'unknown' as const, rows: null };
  }
  // No created type yet: where it goes is known, the tasks it brings are not.
  const rows = draft.createdTypeId === null ? null : preview.data.rows;
  return { target: preview.data.target, today: preview.data.target, rows };
}

/** What Salvar and Simular still need, one line each. */
function ProblemList({ problems }: { problems: readonly CrossBoardProblem[] }) {
  const { t } = useTranslation();
  return (
    <ul className="error-text personal-automations__problems" role="alert">
      {problems.map((problem) => (
        <li key={problem}>{t(`crossBoardAutomations.problems.${problem}`)}</li>
      ))}
    </ul>
  );
}
