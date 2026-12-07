// Configurações › Importar › Runrun.it: the import of spec §10 from the app. Opens in place of the
// list of systems, with "← Importar" at the top (and Esc) to go back.
//
// On the left, the form: the App Key and Token do usuário (password boxes: they are only sent with
// Importar, never saved, so they are typed again after the page reloads), the stages in groups
// (runrunitChoices.ts brings in what a stage needs and locks what a chosen stage needs), the boards
// (all, or some named like `--boards`) and the initial password for the people who come without
// one. On the right, in view while the form scrolls: the run going now or the last one
// (ImportRunPanel), then Importar, with whether to ask Runrun.it again instead of reusing saved
// answers.
import {
  PASSWORD_MIN_LENGTH,
  runrunitStages,
  type ImportRunResponse,
  type RunrunitImportStateResponse,
  type RunrunitStage,
  type StartRunrunitImportBody,
} from '@rr/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../api.js';
import { ChevronLeft } from '../../components/icons.js';
import { Toggle } from '../../components/Toggle.js';
import { currentImportQuery, keys, runrunitImportStateQuery } from '../../queries.js';
import { HelpButton } from '../SectionHeader.js';
import { TabState } from '../TabState.js';
import { ImportRunPanel, isGoing } from './ImportRunPanel.js';
import {
  boardSelectorsOf,
  neededBy,
  RUNRUNIT_GROUPS,
  switchStage,
  type ImportedCounts,
} from './runrunitChoices.js';

type Translate = ReturnType<typeof useTranslation>['t'];

/** "Pessoas, Clientes e Projetos". */
function listOf(t: Translate, stages: readonly RunrunitStage[]): string {
  const names = stages.map((stage) => t(`settings.imports.runrunit.stages.${stage}`));
  return new Intl.ListFormat('pt-BR', { type: 'conjunction' }).format(names);
}

export function RunrunitImport({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation();
  const headingId = useId();
  const back = useRef<HTMLButtonElement>(null);
  const state = useQuery(runrunitImportStateQuery);
  const current = useQuery(currentImportQuery);
  const latest = current.data?.run ?? null;
  const run = latest && latest.source === 'runrunit' ? latest : null;
  useEffect(() => back.current?.focus(), []);

  return (
    <section
      className="imports-screen"
      aria-labelledby={headingId}
      onKeyDown={(event) => {
        // The panel is a <dialog>: without this, the same Esc would close it too.
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        onBack();
      }}
    >
      <header className="imports-screen__top">
        <button
          type="button"
          ref={back}
          className="imports-screen__back"
          // The visible "Importar" alone would share its name with the Importar button below.
          aria-label={t('settings.imports.backLabel')}
          onClick={onBack}
        >
          <ChevronLeft />
          {t('settings.imports.back')}
        </button>
        <div className="imports-screen__heading">
          <h3 className="imports-screen__title" id={headingId}>
            {t('settings.imports.runrunit.title')}
          </h3>
          <HelpButton topic={t('settings.imports.runrunit.title')}>
            {t('settings.imports.runrunit.intro')}
          </HelpButton>
        </div>
      </header>
      {state.data ? (
        <RunrunitForm state={state.data} run={run} isBusy={latest !== null && isGoing(latest)} />
      ) : (
        <>
          {run && <ImportRunPanel run={run} />}
          <TabState error={state.error} />
        </>
      )}
    </section>
  );
}

/**
 * The form on the left, in cards; on the right, a column that stays in view: the run going now or
 * the last one, and the Importar button with what it will bring. On a narrow panel the run comes
 * first and Importar last, under the form.
 */
function RunrunitForm({
  state,
  run,
  isBusy,
}: {
  state: RunrunitImportStateResponse;
  run: ImportRunResponse | null;
  isBusy: boolean;
}) {
  const { t } = useTranslation();
  const formId = useId();
  const queryClient = useQueryClient();
  const imported: ImportedCounts = state.imported;
  const [appKey, setAppKey] = useState('');
  const [userToken, setUserToken] = useState('');
  // A first import brings everything, as `pnpm import:runrunit` does with no --only.
  const [stages, setStages] = useState<RunrunitStage[]>([...runrunitStages]);
  const [addedNote, setAddedNote] = useState<string | null>(null);
  const [isSomeBoards, setIsSomeBoards] = useState(false);
  const [boardText, setBoardText] = useState('');
  const [initialPassword, setInitialPassword] = useState('');
  const [refresh, setRefresh] = useState(false);

  const start = useMutation({
    mutationFn: (body: StartRunrunitImportBody) => api.startRunrunitImport(body),
    onSuccess: ({ run: started }) => {
      // Typed for this run only: it is not kept for the next one.
      setInitialPassword('');
      queryClient.setQueryData(keys.currentImport, { run: started });
    },
  });

  const toggle = (stage: RunrunitStage, isOn: boolean) => {
    const next = switchStage(stages, stage, isOn, imported);
    setStages(next.chosen);
    const forStage = t(`settings.imports.runrunit.stages.${stage}`);
    setAddedNote(
      next.added.length > 0
        ? t('settings.imports.runrunit.added', { stages: listOf(t, next.added), for: forStage })
        : null,
    );
    start.reset();
  };

  const isPeopleOn = stages.includes('users');
  const password = isPeopleOn && initialPassword !== '' ? initialPassword : null;
  const boards = isSomeBoards ? boardSelectorsOf(boardText) : null;
  const problem = formProblem({ appKey, userToken, stages, boards, password });
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (problem !== null || isBusy || start.isPending) return;
    start.mutate({
      appKey: appKey.trim(),
      userToken: userToken.trim(),
      stages,
      boards,
      refresh,
      initialPassword: password,
    });
  };

  return (
    <div className="imports-layout">
      <form id={formId} className="imports-form" onSubmit={onSubmit} noValidate>
        {state.hasUnfinishedRun && !isBusy && (
          <p className="notice imports-form__unfinished">
            {t('settings.imports.runrunit.unfinished')}
          </p>
        )}

        <fieldset className="imports-card">
          <CardTitle
            title={t('settings.imports.runrunit.credentials')}
            help={t('settings.imports.runrunit.credentialsHint')}
          />
          <div className="imports-pair">
            <SecretField
              label={t('settings.imports.runrunit.appKey')}
              value={appKey}
              onChange={setAppKey}
            />
            <SecretField
              label={t('settings.imports.runrunit.userToken')}
              value={userToken}
              onChange={setUserToken}
            />
          </div>
        </fieldset>

        <fieldset className="imports-card">
          <legend className="imports-card__title">
            {t('settings.imports.runrunit.stagesTitle')}
          </legend>
          <div className="imports-groups">
            {RUNRUNIT_GROUPS.map((group) => (
              <div key={group.key} className="imports-group">
                <h4 className="imports-group__title">
                  {t(`settings.imports.runrunit.groups.${group.key}`)}
                </h4>
                {group.stages.map((stage) => (
                  <StageSwitch
                    key={stage}
                    stage={stage}
                    isOn={stages.includes(stage)}
                    neededBy={neededBy(stages, stage, imported)}
                    importedCount={imported[stage] ?? null}
                    onChange={(isOn) => toggle(stage, isOn)}
                  />
                ))}
              </div>
            ))}
          </div>
          {addedNote && (
            <p className="imports-card__note" role="status">
              {addedNote}
            </p>
          )}
        </fieldset>

        <div className="imports-pair imports-pair--cards">
          <fieldset className="imports-card">
            <CardTitle
              title={t('settings.imports.runrunit.boardsTitle')}
              help={
                <>
                  <p>{t('settings.imports.runrunit.allBoardsHint')}</p>
                  <p>{t('settings.imports.runrunit.boardSelectorsHint')}</p>
                </>
              }
            />
            <div
              className="segmented"
              role="group"
              aria-label={t('settings.imports.runrunit.boardsTitle')}
            >
              <button
                type="button"
                className="segmented__option"
                aria-pressed={!isSomeBoards}
                onClick={() => setIsSomeBoards(false)}
              >
                {t('settings.imports.runrunit.allBoards')}
              </button>
              <button
                type="button"
                className="segmented__option"
                aria-pressed={isSomeBoards}
                onClick={() => setIsSomeBoards(true)}
              >
                {t('settings.imports.runrunit.someBoards')}
              </button>
            </div>
            {isSomeBoards && (
              <label className="stacked-field">
                <span className="stacked-field__label">
                  {t('settings.imports.runrunit.boardSelectors')}
                </span>
                <input
                  className="input"
                  value={boardText}
                  placeholder={t('settings.imports.runrunit.boardSelectorsPlaceholder')}
                  onChange={(event) => setBoardText(event.target.value)}
                />
              </label>
            )}
          </fieldset>

          <fieldset className="imports-card" disabled={!isPeopleOn}>
            <CardTitle
              title={t('settings.imports.runrunit.passwordTitle')}
              help={t('settings.imports.runrunit.initialPasswordHint', {
                count: PASSWORD_MIN_LENGTH,
              })}
            />
            <SecretField
              label={t('settings.imports.runrunit.initialPassword')}
              value={isPeopleOn ? initialPassword : ''}
              autoComplete="new-password"
              onChange={(value) => {
                setInitialPassword(value);
                start.reset();
              }}
            />
            {!isPeopleOn && (
              <p className="imports-card__hint">
                {t('settings.imports.runrunit.initialPasswordOff')}
              </p>
            )}
          </fieldset>
        </div>
      </form>

      <aside className="imports-side" aria-label={t('settings.imports.runrunit.sideLabel')}>
        <section className="imports-card imports-action">
          <h4 className="imports-card__title">{t('settings.imports.runrunit.actionTitle')}</h4>
          <p className="imports-action__choice">
            {choiceText(t, stages, boards, password !== null)}
          </p>
          <div className="imports-with-help imports-with-help--end">
            <Toggle checked={refresh} onChange={setRefresh}>
              {t('settings.imports.runrunit.refresh')}
            </Toggle>
            <HelpButton topic={t('settings.imports.runrunit.refresh')}>
              {t('settings.imports.runrunit.refreshHint')}
            </HelpButton>
          </div>
          <button
            type="submit"
            form={formId}
            className="button imports-action__start"
            disabled={problem !== null || isBusy || start.isPending}
          >
            {start.isPending
              ? t('settings.imports.runrunit.starting')
              : t('settings.imports.runrunit.start')}
          </button>
          <FormMessage isBusy={isBusy} problem={problem} error={start.error} />
        </section>
        {run && <ImportRunPanel run={run} />}
      </aside>
    </div>
  );
}

/** "9 etapas · todos os quadros · com senha inicial". */
function choiceText(
  t: Translate,
  stages: readonly RunrunitStage[],
  boards: readonly string[] | null,
  hasPassword: boolean,
): string {
  const parts = [
    t('settings.imports.runrunit.choice.stages', { count: stages.length }),
    boards === null
      ? t('settings.imports.runrunit.choice.allBoards')
      : t('settings.imports.runrunit.choice.someBoards', { count: boards.length }),
  ];
  if (hasPassword) parts.push(t('settings.imports.runrunit.choice.password'));
  return parts.join(' · ');
}

/** Why Importar cannot be pressed yet, or null when it can. */
function formProblem(form: {
  appKey: string;
  userToken: string;
  stages: readonly RunrunitStage[];
  boards: readonly string[] | null;
  password: string | null;
}): 'fillCredentials' | 'chooseStage' | 'fillBoards' | 'shortPassword' | null {
  if (form.appKey.trim() === '' || form.userToken.trim() === '') return 'fillCredentials';
  if (form.stages.length === 0) return 'chooseStage';
  if (form.boards !== null && form.boards.length === 0) return 'fillBoards';
  if (form.password !== null && form.password.length < PASSWORD_MIN_LENGTH) return 'shortPassword';
  return null;
}

function FormMessage({
  isBusy,
  problem,
  error,
}: {
  isBusy: boolean;
  problem: ReturnType<typeof formProblem>;
  error: Error | null;
}) {
  const { t } = useTranslation();
  if (error) {
    return (
      <span className="error-text" role="alert">
        {startErrorText(t, error)}
      </span>
    );
  }
  if (isBusy)
    return <span className="imports-card__hint">{t('settings.imports.runrunit.busy')}</span>;
  if (problem === null) return null;
  return (
    <span className="imports-card__hint">
      {t(`settings.imports.runrunit.${problem}`, { count: PASSWORD_MIN_LENGTH })}
    </span>
  );
}

/** What a refused start says: Runrun.it's refusal, the stages still missing, or the server's. */
function startErrorText(t: Translate, error: Error): string {
  if (!(error instanceof ApiError)) return error.message;
  const details = (error.details ?? {}) as {
    reason?: string;
    missing?: { stage: RunrunitStage; neededBy: RunrunitStage[] }[];
  };
  if (error.code === 'import_source_refused' && details.reason) {
    return t(`settings.imports.refused.${details.reason}`);
  }
  if (error.code === 'import_prerequisites_missing' && details.missing) {
    const items = details.missing.map((missing) =>
      t('settings.imports.missingItem', {
        stage: t(`settings.imports.runrunit.stages.${missing.stage}`),
        neededBy: listOf(t, missing.neededBy),
      }),
    );
    return t('settings.imports.missing', { list: items.join('; ') });
  }
  return error.message;
}

/**
 * A box for a secret: hidden as typed. The Runrun.it keys are never offered to the browser's
 * password store; the initial password may be ("new-password"), as it is one.
 */
function SecretField({
  label,
  value,
  autoComplete = 'off',
  onChange,
}: {
  label: string;
  value: string;
  autoComplete?: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="stacked-field">
      <span className="stacked-field__label">{label}</span>
      <input
        className="input"
        type="password"
        value={value}
        autoComplete={autoComplete}
        spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

/** A card's legend with its "?": what the card is for, there when wanted. */
function CardTitle({ title, help }: { title: string; help: ReactNode }) {
  return (
    <legend className="imports-card__title">
      <span className="imports-with-help">
        {title}
        <HelpButton topic={title}>{help}</HelpButton>
      </span>
    </legend>
  );
}

/**
 * One stage's switch, with how many came before and, when locked, which stages need it; what the
 * stage brings is behind its "?".
 */
function StageSwitch({
  stage,
  isOn,
  neededBy: needers,
  importedCount,
  onChange,
}: {
  stage: RunrunitStage;
  isOn: boolean;
  neededBy: RunrunitStage[];
  importedCount: number | null;
  onChange: (isOn: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const isLocked = isOn && needers.length > 0;
  const hintKey = `settings.imports.runrunit.stageHints.${stage}`;
  const hint = i18n.exists(hintKey) ? t(hintKey) : null;
  const name = t(`settings.imports.runrunit.stages.${stage}`);
  const notes: ReactNode[] = [];
  if (isLocked) {
    notes.push(t('settings.imports.runrunit.neededBy', { stages: listOf(t, needers) }));
  }
  if (importedCount !== null && importedCount > 0) {
    notes.push(t('settings.imports.runrunit.imported', { count: importedCount }));
  }
  return (
    <div className="imports-stage">
      <div className="imports-with-help">
        <Toggle checked={isOn} disabled={isLocked} onChange={onChange}>
          {name}
        </Toggle>
        {hint !== null && <HelpButton topic={name}>{hint}</HelpButton>}
      </div>
      {notes.length > 0 && (
        <span className="imports-stage__notes">
          {notes.map((note, index) => (
            <span key={index}>{note}</span>
          ))}
        </span>
      )}
    </div>
  );
}
